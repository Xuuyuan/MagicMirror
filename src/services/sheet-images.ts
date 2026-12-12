import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { fetch as expoFetch } from 'expo/fetch';
import { embeddedImageData, httpImageUrl, scopedImageHeaders } from '../domain/image-uri';
import { archivedSheetMessage, sheetImageFailureMessage } from './sheet-messages';

export * from './sheet-messages';

const cacheDirectory = new Directory(Paths.cache, 'answer-sheets');
const cacheMaxAge = 7 * 24 * 60 * 60 * 1000;
const cacheMaxBytes = 64 * 1024 * 1024;
const cacheMaxFiles = 128;
const cacheSweepInterval = 60 * 1000;
interface ImageDownload {
  accountId?: string;
  promise: Promise<string>;
  controller?: AbortController;
  consumers: number;
}
const inFlight = new Map<string, ImageDownload>();
const readers = new Map<string, number>();
const removedAccounts = new Set<string>();
const refreshedFiles = new Map<string, File>();
const supersededFiles = new Map<string, File>();
let refreshSequence = 0;
let lastSweep = -Infinity;
let filesUntilSweep = 0;
let bytesUntilSweep = 0;
let sweepAfterRead = false;
let capacityBlocked = false;
let pendingSweep: ReturnType<typeof setTimeout> | undefined;
let legacyCacheChecked = false;

function removeLegacySheetImages() {
  if (legacyCacheChecked) return;
  if (cacheDirectory.exists) {
    for (const entry of cacheDirectory.list()) {
      if (entry instanceof File && /\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/i.test(entry.uri))
        entry.delete();
    }
  }
  legacyCacheChecked = true;
}

interface SheetCacheUse {
  accountId?: string;
  retain: (release: () => void) => void;
  signal?: AbortSignal;
}

async function accountDirectory(accountId: string): Promise<Directory> {
  const owner = await digestStringAsync(CryptoDigestAlgorithm.SHA256, accountId);
  return new Directory(cacheDirectory, `account-${owner}`);
}

function expired(modified: number | null | undefined, now: number) {
  return modified != null && now - modified >= cacheMaxAge;
}

function sweepCache() {
  clearTimeout(pendingSweep);
  pendingSweep = undefined;
  const now = Date.now();
  lastSweep = now;
  try {
    if (!cacheDirectory.exists) {
      filesUntilSweep = cacheMaxFiles;
      bytesUntilSweep = cacheMaxBytes;
      capacityBlocked = sweepAfterRead = false;
      return;
    }
    const entries = cacheDirectory
      .list()
      .flatMap((item) =>
        item instanceof Directory && item.name.startsWith('account-') ? item.list() : [item],
      );
    const files = entries
      .filter((item): item is File => item instanceof File)
      .map((file) => ({ file, ...file.info() }))
      .filter((entry) => entry.exists)
      .sort((first, second) => (first.modificationTime ?? 0) - (second.modificationTime ?? 0));
    let count = files.length;
    let bytes = files.reduce((total, entry) => total + (entry.size ?? 0), 0);
    // 留出少量容量，连续写入时避免为每张新图扫描整个目录。
    const countLimit = count > cacheMaxFiles ? cacheMaxFiles - 16 : cacheMaxFiles;
    const bytesLimit = bytes > cacheMaxBytes ? cacheMaxBytes - 8 * 1024 * 1024 : cacheMaxBytes;
    let retainedExpired = false;
    for (const entry of files) {
      const stale = expired(entry.modificationTime, now);
      if (!stale && count <= countLimit && bytes <= bytesLimit) continue;
      if (readers.has(entry.file.uri) || inFlight.has(entry.file.uri)) {
        retainedExpired ||= stale;
        continue;
      }
      entry.file.delete();
      count--;
      bytes -= entry.size ?? 0;
    }
    filesUntilSweep = cacheMaxFiles - count;
    bytesUntilSweep = cacheMaxBytes - bytes;
    capacityBlocked = count > cacheMaxFiles || bytes > cacheMaxBytes;
    sweepAfterRead = retainedExpired || capacityBlocked;
    for (const [path, file] of refreshedFiles) {
      if (!inFlight.has(file.uri) && !file.exists) refreshedFiles.delete(path);
    }
  } catch {
    // 缓存维护失败不应阻止正常预览或保存。
  }
}

function discardSuperseded(file: File) {
  if (readers.has(file.uri)) {
    supersededFiles.set(file.uri, file);
    return;
  }
  supersededFiles.delete(file.uri);
  try {
    if (file.exists) file.delete();
  } catch {
    // 之后仍可由容量或过期清理回收旧文件。
  }
}

function reserveRead(path: string) {
  readers.set(path, (readers.get(path) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (readers.get(path) ?? 1) - 1;
    if (remaining > 0) readers.set(path, remaining);
    else {
      readers.delete(path);
      const superseded = supersededFiles.get(path);
      if (superseded) discardSuperseded(superseded);
      // 滚动或卸载时多个缩略图会连续释放，最后一个读者退出时立即清理。
      if (sweepAfterRead) {
        if (!readers.size) sweepCache();
        else pendingSweep ??= setTimeout(sweepCache, 50);
      }
    }
  };
}

function maintainCache(written?: File) {
  try {
    if (written) {
      filesUntilSweep--;
      bytesUntilSweep -= written.size ?? 0;
    }
    const overLimit = filesUntilSweep < 0 || bytesUntilSweep < 0;
    // 上次扫描已清掉所有可淘汰文件。新增的受保护图片也只能等释放后回收。
    const waitForRelease =
      capacityBlocked && readers.size > 0 && (!written || readers.has(written.uri));
    if ((overLimit && !waitForRelease) || Date.now() - lastSweep >= cacheSweepInterval)
      sweepCache();
  } catch {
    // 文件元数据读取失效不影响本次图片加载。
    lastSweep = -Infinity;
  }
}

export async function removeSheetImageCacheForAccount(accountId: string): Promise<void> {
  removedAccounts.add(accountId);
  const directory = await accountDirectory(accountId);
  const pending = Array.from(inFlight.values()).filter((task) => task.accountId === accountId);
  pending.forEach((task) => task.controller?.abort());
  const remove = () => {
    if (directory.exists) directory.delete();
    removeLegacySheetImages();
    for (const path of refreshedFiles.keys()) {
      if (path.startsWith(`${directory.uri}/`)) refreshedFiles.delete(path);
    }
    lastSweep = -Infinity;
  };
  try {
    remove();
  } finally {
    // 原生下载可能在目录删除之后才完成，完成后再次清理同一账号的目录。
    if (pending.length)
      void Promise.allSettled(pending.map((task) => task.promise))
        .then(remove)
        .catch(() => undefined);
  }
}

/** Only diagnose failed Zhixue storage reads; never forward account headers to OSS. */
export async function sheetImageErrorMessage(uri: string): Promise<string> {
  const url = httpImageUrl(uri);
  if (
    url?.protocol !== 'https:' ||
    !/^zhixue(?:-[a-z0-9]+)?\.oss-[a-z0-9-]+\.aliyuncs\.com$/i.test(url.hostname)
  )
    return sheetImageFailureMessage;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      (async () => {
        const response = await expoFetch(uri, {
          credentials: 'omit',
          redirect: 'error',
          signal: controller.signal,
        });
        if (response.status !== 403) return sheetImageFailureMessage;
        const body = await response.text();
        return /<Code>\s*InvalidObjectState\s*<\/Code>/.test(body)
          ? archivedSheetMessage
          : sheetImageFailureMessage;
      })(),
      new Promise<string>((resolve) => {
        timer = setTimeout(() => {
          resolve(sheetImageFailureMessage);
          controller.abort();
        }, 8000);
      }),
    ]);
  } catch {
    return sheetImageFailureMessage;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function downloadToCache(
  uri: string,
  directory: Directory,
  file: File,
  embedded: ReturnType<typeof embeddedImageData>,
  headers: Record<string, string> | undefined,
  controller?: AbortController,
): Promise<string> {
  if (file.exists) file.delete();
  directory.create({ intermediates: true, idempotent: true });
  try {
    if (embedded) {
      file.write(embedded.base64, { encoding: 'base64' });
      return file.uri;
    }
    if (controller) {
      await downloadImageWithoutCookieJar(uri, headers, file, controller);
      return file.uri;
    }
    const downloaded = await File.downloadFileAsync(uri, file, { idempotent: true });
    return downloaded.uri;
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
}

async function downloadImageWithoutCookieJar(
  uri: string,
  headers: Record<string, string> | undefined,
  file: File,
  controller: AbortController,
): Promise<void> {
  const initial = httpImageUrl(uri);
  if (!initial) throw new Error(sheetImageFailureMessage);
  let target = initial;
  let requestHeaders = headers;
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    // Expo fetch can disable native redirects. Remove all report headers when leaving the origin.
    for (let redirects = 0; redirects <= 5; redirects++) {
      const response = await expoFetch(target.href, {
        headers: requestHeaders,
        credentials: 'omit',
        redirect: 'manual',
        signal: controller.signal,
      });
      const body = response.body;
      if (response.ok && body) {
        file.create();
        await body.pipeTo(file.writableStream(), { signal: controller.signal });
        return;
      }
      const location = response.headers.get('location');
      await body?.cancel();
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) break;
      const next = httpImageUrl(location, target.href);
      if (!next || (target.protocol === 'https:' && next.protocol !== 'https:')) break;
      if (next.origin !== target.origin) requestHeaders = undefined;
      target = next;
    }
    throw new Error(sheetImageFailureMessage);
  } finally {
    clearTimeout(timer);
  }
}

/** 下载任务和文件都按图片与会话请求头隔离。 */
async function cachedImage(
  uri: string,
  headers: Record<string, string> | undefined,
  forceRefresh: boolean,
  downloadWithoutCredentials: boolean,
  cache?: SheetCacheUse,
): Promise<string> {
  const accountId = cache?.accountId;
  removeLegacySheetImages();
  const signal = cache?.signal;
  const directory = accountId ? await accountDirectory(accountId) : cacheDirectory;
  const useIsolatedFetch = !!headers || downloadWithoutCredentials;
  const requestHeaders = downloadWithoutCredentials ? undefined : scopedImageHeaders(uri, headers);
  const name = await digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    useIsolatedFetch ? JSON.stringify([uri, Object.entries(requestHeaders ?? {}).sort()]) : uri,
  );
  if (signal?.aborted || (accountId && removedAccounts.has(accountId)))
    throw new Error(sheetImageFailureMessage);
  const embedded = embeddedImageData(uri);
  const extension = embedded?.extension ?? 'png';
  const canonical = new File(directory, `${name}.${extension}`);
  let file = refreshedFiles.get(canonical.uri) ?? canonical;
  let task = inFlight.get(file.uri);
  if (task?.controller?.signal.aborted) {
    // 等旧任务完成文件清理，再允许同一个缓存路径启动新任务。
    await task.promise.catch(() => undefined);
    return cachedImage(uri, headers, forceRefresh, downloadWithoutCredentials, cache);
  }
  if (!task) {
    const previous = forceRefresh && readers.has(file.uri) && file.exists ? file : undefined;
    if (previous) {
      // 让强制刷新使用新文件，保留正在查看或写入相册的旧副本。
      file = new File(directory, `${name}-refresh-${++refreshSequence}.${extension}`);
      refreshedFiles.set(canonical.uri, file);
    }
    const path = file.uri;
    const reusing =
      file.exists &&
      (readers.has(path) || (!forceRefresh && !expired(file.modificationTime, Date.now())));
    const controller =
      !reusing && !embedded && useIsolatedFetch ? new AbortController() : undefined;
    const loading = reusing
      ? Promise.resolve(path)
      : downloadToCache(uri, directory, file, embedded, requestHeaders, controller);
    const promise = loading
      .then(
        (result) => {
          if (previous) discardSuperseded(previous);
          maintainCache(reusing ? undefined : file);
          return result;
        },
        (error: unknown) => {
          if (previous && refreshedFiles.get(canonical.uri) === file) {
            if (previous.uri === canonical.uri) refreshedFiles.delete(canonical.uri);
            else refreshedFiles.set(canonical.uri, previous);
          }
          throw error;
        },
      )
      .finally(() => inFlight.delete(path));
    task = { accountId, promise, controller, consumers: 0 };
    inFlight.set(path, task);
  }
  const release = cache && reserveRead(file.uri);
  const download = task;
  download.consumers++;
  const cancel = () => {
    download.consumers--;
    release?.();
    if (!download.consumers && inFlight.get(file.uri) === download) download.controller?.abort();
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await download.promise;
    if (signal?.aborted || (accountId && removedAccounts.has(accountId)))
      throw new Error(sheetImageFailureMessage);
    if (cache && release) cache.retain(release);
    return result;
  } catch (error) {
    release?.();
    if (signal?.aborted || (accountId && removedAccounts.has(accountId)))
      throw new Error(sheetImageFailureMessage);
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!signal?.aborted) download.consumers--;
  }
}

/**
 * 需要指定会话头或明确禁用系统 Cookie 的图片先下载到缓存，再交给 Image 渲染。
 * 其他图片保留远程 URL。
 */
export function fetchSheetImage(
  uri: string,
  headers?: Record<string, string>,
  forceRefresh = false,
  downloadWithoutCredentials = false,
  cache?: SheetCacheUse,
): Promise<string> {
  if (embeddedImageData(uri)) return Promise.resolve(uri);
  if (!headers && !downloadWithoutCredentials) return Promise.resolve(uri);
  return cachedImage(uri, headers, forceRefresh, downloadWithoutCredentials, cache);
}

/** 把图片下载到缓存并返回本地文件路径（保存到相册用）；重复调用复用缓存与去重。 */
export function downloadSheetImage(
  uri: string,
  headers?: Record<string, string>,
  downloadWithoutCredentials = false,
  cache?: SheetCacheUse,
): Promise<string> {
  return cachedImage(uri, headers, false, downloadWithoutCredentials, cache);
}
