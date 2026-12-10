import { z } from 'zod';
import * as Device from 'expo-device';
import type { File } from 'expo-file-system';
import appConfig from '../../app.json';
import { loadApkRuntime } from './apk-runtime';
import { requestWithTimeout } from './http';

export const updateRepository = 'Xuuyuan/MagicMirror';
export const updateMirrorBase = 'https://gh-proxy.org';
const releaseVersionSource = String.raw`\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?`;
const releaseVersionPattern = new RegExp(`^${releaseVersionSource}$`);
// 每个发布版本按架构组各带一个包，第二个捕获组是架构组名（all 为兜底）。
export const updateAssetPattern = new RegExp(
  `^MagicMirror-(${releaseVersionSource})-(arm64-v8a|x86_64|all)-signed\\.apk$`,
);
export const updateFallbackArchitecture = 'all';
const sha256Pattern = /^[a-f0-9]{64}$/i;
const apkReadSize = 16 * 1024;
const apkReadBeforeYield = 512 * 1024;

const releaseSchema = z.object({
  tag_name: z.string(),
  name: z.string().nullable(),
  body: z.string().nullable(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  published_at: z.string().nullable(),
  assets: z.array(
    z.object({
      name: z.string(),
      size: z.number(),
      browser_download_url: z.string().url(),
      digest: z.string().nullable().optional(),
    }),
  ),
});

const releasesSchema = z.array(releaseSchema);

export type UpdateRelease = {
  version: string;
  tag: string;
  title: string;
  notes: string;
  publishedAt?: string;
  apkUrl: string;
  apkName: string;
  apkSize: number;
  checksumUrl?: string;
  checksum?: string;
};

export type UpdateReleaseNotes = {
  version: string;
  title: string;
  notes: string;
  publishedAt?: string;
};

export type UpdateCheckResult = {
  currentVersion: string;
  currentRelease?: UpdateReleaseNotes;
  release?: UpdateRelease;
  unavailable?: UpdateUnavailable;
};

export type UpdateUnavailable = {
  version: string;
  reason: 'no-compatible-apk' | 'missing-checksum';
};

export function getCurrentVersion(): string {
  return appConfig.expo?.version ?? '0.0.0';
}

function stripPrefix(version: string): string {
  return version.trim().replace(/^v/i, '');
}

export function compareVersions(left: string, right: string): number {
  const parse = (value: string) => {
    const [core, pre = ''] = stripPrefix(value).split('-', 2);
    const numbers = core.split('.').map((part) => Number(part));
    const preParts = pre ? pre.split('.') : [];
    return { numbers, preParts };
  };
  const a = parse(left);
  const b = parse(right);
  for (let i = 0; i < 3; i += 1) {
    if ((a.numbers[i] ?? 0) !== (b.numbers[i] ?? 0))
      return (a.numbers[i] ?? 0) > (b.numbers[i] ?? 0) ? 1 : -1;
  }
  if (!a.preParts.length || !b.preParts.length)
    return a.preParts.length === b.preParts.length ? 0 : a.preParts.length ? -1 : 1;
  for (let i = 0; i < Math.max(a.preParts.length, b.preParts.length); i += 1) {
    const av = a.preParts[i];
    const bv = b.preParts[i];
    if (av === undefined) return -1;
    if (bv === undefined) return 1;
    if (av === bv) continue;
    const an = /^\d+$/.test(av);
    const bn = /^\d+$/.test(bv);
    if (an && bn) return Number(av) > Number(bv) ? 1 : -1;
    if (an !== bn) return an ? -1 : 1;
    return av > bv ? 1 : -1;
  }
  return 0;
}

export function shouldPromptForRelease(
  releaseVersion: string,
  ignoredVersion?: string,
  manual = false,
): boolean {
  return manual || !ignoredVersion || compareVersions(releaseVersion, ignoredVersion) > 0;
}

function mirrorUrl(url: string, mirror = updateMirrorBase): string {
  return mirror ? `${mirror.replace(/\/$/, '')}/${url}` : url;
}

export function getReleaseApiUrl(mirror = updateMirrorBase): string {
  return mirrorUrl(`https://api.github.com/repos/${updateRepository}/releases?per_page=20`, mirror);
}

export function getDownloadUrl(url: string, mirror = updateMirrorBase): string {
  return mirrorUrl(url, mirror);
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await requestWithTimeout(
    fetch,
    url,
    {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MagicMirror-update-check' },
    },
    15000,
  );
  if (!response.ok) throw new Error(`更新源返回 HTTP ${response.status}`);
  return response.json();
}

type ReleaseAsset = z.infer<typeof releaseSchema>['assets'][number];

// 取不到架构信息（例如非 Android）时返回空数组，选包时自然回退到 all 包。
export function getDeviceAbis(): string[] {
  return Device.supportedCpuArchitectures ?? [];
}

export function selectArchitectureAsset(
  assets: ReleaseAsset[],
  version: string,
  deviceAbis: string[],
): ReleaseAsset | undefined {
  const byGroup = new Map<string, ReleaseAsset>();
  for (const asset of assets) {
    const matched = updateAssetPattern.exec(asset.name);
    if (matched && stripPrefix(matched[1]) === version) byGroup.set(matched[2], asset);
  }
  for (const abi of deviceAbis) {
    const sameArchitecture = byGroup.get(abi);
    if (sameArchitecture) return sameArchitecture;
  }
  return byGroup.get(updateFallbackArchitecture);
}

function releaseAssetChecksum(asset: ReleaseAsset): string | undefined {
  return /^sha256:([a-f0-9]{64})$/i.exec(asset.digest ?? '')?.[1]?.toLowerCase();
}

export async function checkForUpdate(
  currentVersion = getCurrentVersion(),
  mirror = updateMirrorBase,
): Promise<UpdateCheckResult> {
  const parsed = releasesSchema.parse(await fetchJson(getReleaseApiUrl(mirror)));
  const deviceAbis = getDeviceAbis();
  const currentIsPreRelease = /-(?:alpha|beta|rc)\./.test(currentVersion);
  const candidates = parsed
    .filter((release) => !release.draft && (currentIsPreRelease || !release.prerelease))
    .map((release) => ({ release, version: stripPrefix(release.tag_name) }))
    .filter(({ version }) => releaseVersionPattern.test(version));
  const current = candidates.find(({ version }) => compareVersions(version, currentVersion) === 0);
  const currentRelease = current
    ? {
        version: current.version,
        title: current.release.name?.trim() || current.release.tag_name,
        notes: current.release.body?.trim() || '暂无更新日志。',
        publishedAt: current.release.published_at ?? undefined,
      }
    : undefined;
  const newer = candidates
    .filter(({ version }) => compareVersions(version, currentVersion) > 0)
    .sort((a, b) => compareVersions(b.version, a.version));
  let unavailable: UpdateUnavailable | undefined;
  for (const { release, version } of newer) {
    const preferred = selectArchitectureAsset(release.assets, version, deviceAbis);
    if (!preferred) {
      unavailable ??= { version, reason: 'no-compatible-apk' };
      continue;
    }
    const checksumUrl = release.assets.find(
      (asset) => asset.name === 'SHA256SUMS.txt',
    )?.browser_download_url;
    const apk =
      checksumUrl || releaseAssetChecksum(preferred)
        ? preferred
        : selectArchitectureAsset(release.assets.filter(releaseAssetChecksum), version, deviceAbis);
    if (!apk) {
      unavailable ??= { version, reason: 'missing-checksum' };
      continue;
    }
    return {
      currentVersion,
      currentRelease,
      release: {
        version,
        tag: release.tag_name,
        title: release.name?.trim() || release.tag_name,
        notes: release.body?.trim() || '暂无更新日志。',
        publishedAt: release.published_at ?? undefined,
        apkUrl: apk.browser_download_url,
        apkName: apk.name,
        apkSize: apk.size,
        checksumUrl,
        checksum: releaseAssetChecksum(apk),
      },
    };
  }
  return { currentVersion, currentRelease, release: undefined, unavailable };
}

function parseChecksum(text: string, assetName: string): string | undefined {
  let checksum: string | undefined;
  for (const line of text.split(/\r?\n/)) {
    const match = /^(\S+)[ \t]+\*?(.+)$/.exec(line.trim());
    if (match?.[2] !== assetName) continue;
    const value = match[1].toLowerCase();
    if (!sha256Pattern.test(value) || (checksum && checksum !== value)) return undefined;
    checksum = value;
  }
  return checksum;
}

async function resolveChecksum(release: UpdateRelease, mirror: string): Promise<string> {
  if (release.checksum && sha256Pattern.test(release.checksum))
    return release.checksum.toLowerCase();
  if (release.checksumUrl) {
    const response = await requestWithTimeout(fetch, getDownloadUrl(release.checksumUrl, mirror));
    if (!response.ok) throw new Error(`更新校验文件返回 HTTP ${response.status}`);
    const checksum = parseChecksum(await response.text(), release.apkName);
    if (checksum) return checksum;
  }
  throw new Error('更新包缺少有效的 SHA-256 校验值。');
}

async function hashApk(
  file: File,
  { FileMode, createSha256, binary }: Awaited<ReturnType<typeof loadApkRuntime>>,
): Promise<string> {
  const hash = createSha256();
  const handle = file.open(FileMode.ReadOnly);
  let bytesSinceYield = 0;
  try {
    for (;;) {
      const chunk = handle.readBytes(apkReadSize);
      if (!chunk.length) break;
      hash.update(binary.raw.encode(chunk));
      bytesSinceYield += chunk.length;
      if (bytesSinceYield >= apkReadBeforeYield) {
        bytesSinceYield = 0;
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    return hash.digest().toHex();
  } finally {
    handle.close();
  }
}

export async function downloadUpdate(
  release: UpdateRelease,
  onProgress: (progress: number) => void,
  mirror = updateMirrorBase,
): Promise<string> {
  const checksum = await resolveChecksum(release, mirror);
  const runtime = await loadApkRuntime();
  const { File, Paths } = runtime;
  const destination = new File(Paths.cache, release.apkName);
  try {
    if (destination.exists) destination.delete();
    const task = File.createDownloadTask(getDownloadUrl(release.apkUrl, mirror), destination, {
      onProgress: ({ bytesWritten, totalBytes }) =>
        onProgress(totalBytes > 0 ? bytesWritten / totalBytes : 0),
    });
    const file = await task.downloadAsync();
    if (!file) throw new Error('更新下载未完成。');
    if ((await hashApk(file, runtime)) !== checksum)
      throw new Error('更新包校验失败，文件可能已损坏。');
    onProgress(1);
    return file.uri;
  } catch (error) {
    try {
      if (destination.exists) destination.delete();
    } catch {
      // 保留下载或校验的原始错误，避免缓存清理失败掩盖原因。
    }
    throw error;
  }
}

export class MissingUpdateFileError extends Error {
  constructor() {
    super('更新包已从缓存中清除，请重新下载。');
  }
}

export class UpdateInstallPermissionError extends Error {}

export async function installUpdate(fileUri: string): Promise<void> {
  const [{ startActivityAsync }, { getContentUriAsync }, { File }] = await Promise.all([
    import('expo-intent-launcher'),
    import('expo-file-system/legacy'),
    import('expo-file-system'),
  ]);
  const file = new File(fileUri);
  if (!file.exists) throw new MissingUpdateFileError();
  try {
    await startActivityAsync('android.intent.action.VIEW', {
      data: await getContentUriAsync(fileUri),
      type: 'application/vnd.android.package-archive',
      flags: 1,
    });
  } catch (error) {
    if (!file.exists) throw new MissingUpdateFileError();
    if (
      error instanceof Error &&
      /permission denial|securityexception|request_install_packages/i.test(error.message)
    )
      throw new UpdateInstallPermissionError();
    throw error;
  }
}
