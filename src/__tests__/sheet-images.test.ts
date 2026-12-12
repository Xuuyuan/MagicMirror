import {
  downloadSheetImage,
  fetchSheetImage,
  removeSheetImageCacheForAccount,
  sheetImageErrorMessage,
  archivedSheetMessage,
  sheetImageFailureMessage,
} from '@/src/services/sheet-images';

jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const modified = new Map<string, number>();
  const sizes = new Map<string, number>();
  const downloads: string[] = [];
  const failures = new Set<string>();
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    create() {
      /* 测试替身不需要真实目录。 */
    }
    get exists() {
      return [...files.keys()].some((path) => path.startsWith(`${this.uri}/`));
    }
    get name() {
      return this.uri.split('/').at(-1);
    }
    list() {
      const entries = new Map<string, Directory | File>();
      for (const file of files.keys()) {
        if (!file.startsWith(`${this.uri}/`)) continue;
        const suffix = file.slice(this.uri.length + 1);
        const [name, ...descendants] = suffix.split('/');
        if (descendants.length) entries.set(name, new Directory(this, name));
        else entries.set(name, new File(file));
      }
      return [...entries.values()];
    }
    delete() {
      for (const file of files.keys()) {
        if (file.startsWith(`${this.uri}/`)) new File(file).delete();
      }
    }
  }
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get exists() {
      return files.has(this.uri);
    }
    get modificationTime() {
      return modified.get(this.uri);
    }
    get size() {
      return sizes.get(this.uri) ?? files.get(this.uri)?.length;
    }
    info() {
      return { exists: this.exists, modificationTime: this.modificationTime, size: this.size };
    }
    delete() {
      files.delete(this.uri);
      modified.delete(this.uri);
      sizes.delete(this.uri);
    }
    write(content: string | Uint8Array, options?: { encoding?: string }) {
      files.set(this.uri, `${options?.encoding}:${content}`);
      modified.set(this.uri, Date.now());
    }
    create() {
      files.set(this.uri, '');
      modified.set(this.uri, Date.now());
    }
    writableStream() {
      return new WritableStream<Uint8Array>({
        write: (chunk) => this.write(chunk),
      });
    }
    static async downloadFileAsync(url: string, destination: { uri: string }) {
      downloads.push(url);
      if (failures.has(url)) {
        files.set(destination.uri, 'partial');
        throw new Error('下载失败');
      }
      files.set(destination.uri, 'image');
      modified.set(destination.uri, Date.now());
      return destination;
    }
  }
  return {
    Directory,
    File,
    Paths: { cache: { uri: 'file:///cache' } },
    files,
    modified,
    sizes,
    downloads,
    failures,
  };
});
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

describe('智学网图片错误识别', () => {
  const url = 'https://zhixue-sc.oss-cn-hangzhou.aliyuncs.com/fictional.jpg?Signature=fictional';
  let transport: jest.Mock;
  beforeEach(() => {
    transport = nativeFetch.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  it('识别403响应中的InvalidObjectState，不附带账号请求头', async () => {
    transport.mockResolvedValue({
      status: 403,
      text: async () => '<Error><Code>InvalidObjectState</Code></Error>',
    });
    await expect(sheetImageErrorMessage(url)).resolves.toBe(archivedSheetMessage);
    expect(transport).toHaveBeenCalledWith(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
  });
  it.each([
    [403, '<Error><Code>AccessDenied</Code></Error>'],
    [404, '<Error><Code>NoSuchKey</Code></Error>'],
    [200, 'InvalidObjectState'],
  ])('不把其他错误误报为归档（%s）', async (status, body) => {
    transport.mockResolvedValue({ status, text: async () => body });
    await expect(sheetImageErrorMessage(url)).resolves.toBe(sheetImageFailureMessage);
  });
  it('其他平台不发起额外诊断请求', async () => {
    await expect(sheetImageErrorMessage('https://example.test/fictional.jpg')).resolves.toBe(
      sheetImageFailureMessage,
    );
    expect(transport).not.toHaveBeenCalled();
  });
  it('网络或响应体读取停滞时8秒结束诊断', async () => {
    jest.useFakeTimers();
    transport.mockResolvedValue({ status: 403, text: () => new Promise(() => {}) });
    const pending = sheetImageErrorMessage(url);
    await jest.advanceTimersByTimeAsync(8000);
    await expect(pending).resolves.toBe(sheetImageFailureMessage);
    expect(transport.mock.calls[0][1].signal.aborted).toBe(true);
  });
});

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) =>
    jest
      .requireActual<{
        createHash: (algorithm: string) => {
          update: (input: string) => { digest: (format: string) => string };
        };
      }>('node:crypto')
      .createHash('sha256')
      .update(value)
      .digest('hex'),
}));

const fileSystem = jest.requireMock('expo-file-system') as {
  files: Map<string, string>;
  modified: Map<string, number>;
  sizes: Map<string, number>;
  downloads: string[];
  failures: Set<string>;
};
const nativeFetch = jest.requireMock<{ fetch: jest.Mock }>('expo/fetch').fetch;
const reportHeaders = {
  Cookie: 'ASP.NET_SessionId=fictional',
  Referer: 'https://example.test/report/singleGroup/REPORT123',
};

describe('答题卡图片缓存', () => {
  it.each(['read', 'remove'])('升级后首次 %s 清理旧缓存并保留其他文件', async (action) => {
    await jest.isolateModulesAsync(async () => {
      const cache = jest.requireActual<typeof import('@/src/services/sheet-images')>(
        '@/src/services/sheet-images',
      );
      const { files } = jest.requireMock('expo-file-system') as typeof fileSystem;
      const root = 'file:///cache/answer-sheets';
      const name = 'a'.repeat(64) + '.jpg';
      const legacy = root + '/' + name;
      const other = root + '/account-other/' + name;
      const unrelated = root + '/other.txt';
      for (const path of [legacy, other, unrelated]) files.set(path, 'fictional');
      if (action === 'remove') await cache.removeSheetImageCacheForAccount('fictional-deleted');
      else await cache.downloadSheetImage('https://example.test/image.png');
      expect(files.has(legacy)).toBe(false);
      expect(files.has(other)).toBe(true);
      expect(files.has(unrelated)).toBe(true);
    });
  });
  beforeEach(() => {
    fileSystem.files.clear();
    fileSystem.modified.clear();
    fileSystem.sizes.clear();
    fileSystem.downloads.length = 0;
    fileSystem.failures.clear();
    nativeFetch.mockReset().mockImplementation(() => Promise.resolve(new Response('image')));
  });
  afterEach(() => jest.restoreAllMocks());

  it('在不需要额外请求头时保留远程地址', async () => {
    await expect(fetchSheetImage('https://example.test/paper.png')).resolves.toBe(
      'https://example.test/paper.png',
    );
    expect(fileSystem.downloads).toEqual([]);
  });

  it('复用同一图片的缓存，不同图片使用独立缓存文件', async () => {
    const url = 'https://example.test/secure/paper.png';
    const first = await fetchSheetImage(url, reportHeaders);
    expect(fileSystem.files.has(first)).toBe(true);
    await expect(fetchSheetImage(url, reportHeaders)).resolves.toBe(first);
    expect(nativeFetch.mock.calls.map(([url]) => url)).toEqual([url]);
    const otherUrl = 'https://example.test/secure/other-paper.png';
    const other = await fetchSheetImage(otherUrl, reportHeaders);
    expect(other).not.toBe(first);
    expect(fileSystem.files.has(other)).toBe(true);
    await expect(fetchSheetImage(otherUrl, reportHeaders)).resolves.toBe(other);
    await expect(downloadSheetImage(url, reportHeaders)).resolves.toBe(first);
    expect(nativeFetch.mock.calls.map(([url]) => url)).toEqual([url, otherUrl]);
    expect(fileSystem.downloads).toEqual([]);
  });

  it('强制刷新时不会复用旧缓存', async () => {
    const url = 'https://example.test/secure/refresh.png';
    const first = await fetchSheetImage(url, reportHeaders);
    await expect(fetchSheetImage(url, reportHeaders, true)).resolves.toBe(first);
    expect(nativeFetch.mock.calls.map(([url]) => url)).toEqual([url, url]);
  });

  it('下载失败时清理未完成文件', async () => {
    const url = 'https://example.test/expired/paper.png';
    fileSystem.failures.add(url);
    await expect(downloadSheetImage(url)).rejects.toThrow('下载失败');
    expect([...fileSystem.files.keys()]).toEqual([]);
  });

  it('keeps account headers for HTTPS redirects on the report origin only', async () => {
    const original = 'https://example.test/secure/paper.png';
    const signed = 'https://storage.example/sheet.png?signature=fictional';
    nativeFetch
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: '/next' } }))
      .mockResolvedValueOnce(new Response(null, { status: 307, headers: { Location: signed } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: original } }));
    await expect(downloadSheetImage(original, reportHeaders)).resolves.toMatch(/^file:/);
    const request = {
      credentials: 'omit',
      redirect: 'manual',
      signal: expect.any(AbortSignal),
    };
    expect(nativeFetch.mock.calls).toEqual([
      [original, { ...request, headers: reportHeaders }],
      ['https://example.test/next', { ...request, headers: reportHeaders }],
      [signed, { ...request, headers: undefined }],
      [original, { ...request, headers: undefined }],
    ]);
    expect(fileSystem.downloads).toEqual([]);
  });

  it('blocks HTTP downgrades and does not retry with the native image downloader', async () => {
    nativeFetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { Location: 'http://example.test/next' } }),
    );
    await expect(
      fetchSheetImage('https://example.test/secure/paper.png', reportHeaders),
    ).rejects.toThrow(sheetImageFailureMessage);
    expect(nativeFetch).toHaveBeenCalledTimes(1);
    expect(fileSystem.downloads).toEqual([]);
    expect([...fileSystem.files.keys()]).toEqual([]);
  });

  it('downloads a signed URL without mismatched report headers', async () => {
    const signed = 'https://storage.example/sheet.png?signature=fictional';
    await expect(downloadSheetImage(signed, reportHeaders)).resolves.toMatch(/^file:/);
    expect(nativeFetch).toHaveBeenCalledWith(signed, {
      headers: undefined,
      credentials: 'omit',
      redirect: 'manual',
      signal: expect.any(AbortSignal),
    });
    expect(fileSystem.downloads).toEqual([]);
  });

  it('shares the anonymous cache for preview and save of an official HTTP signed image', async () => {
    const signed = 'http://exam.example/sheet.png?signature=fictional';
    const preview = await fetchSheetImage(signed, reportHeaders, false, true);
    await expect(downloadSheetImage(signed, undefined, true)).resolves.toBe(preview);
    expect(nativeFetch).toHaveBeenCalledTimes(1);
    expect(nativeFetch).toHaveBeenCalledWith(signed, {
      headers: undefined,
      credentials: 'omit',
      redirect: 'manual',
      signal: expect.any(AbortSignal),
    });
    expect(fileSystem.downloads).toEqual([]);
  });

  it('isolates cached files and pending downloads for the same URL across sessions', async () => {
    const url = 'https://example.test/secure/paper.png';
    const otherHeaders = { ...reportHeaders, Cookie: 'ASP.NET_SessionId=other-fictional' };
    const [first, second, repeated] = await Promise.all([
      fetchSheetImage(url, reportHeaders),
      downloadSheetImage(url, otherHeaders),
      downloadSheetImage(url, reportHeaders),
    ]);
    expect(first).toBe(repeated);
    expect(first).not.toBe(second);
    expect(nativeFetch).toHaveBeenCalledTimes(2);
  });

  it('previews and saves embedded images without issuing a network download', async () => {
    const uri = 'data:image/jpg;base64,/9j/2Q==';
    await expect(fetchSheetImage(uri, { Referer: 'https://example.test' })).resolves.toBe(uri);
    const saved = await downloadSheetImage(uri);
    expect(saved).toMatch(/\.jpg$/);
    expect(fileSystem.files.get(saved)).toBe('base64:/9j/2Q==');
    expect(fileSystem.downloads).toEqual([]);
  });

  it('limits the number and total size of completed cache files', async () => {
    const paths: string[] = [];
    for (let index = 0; index < 132; index++) {
      paths.push(
        await downloadSheetImage(`https://example.test/sheet.png?fake-signature=${index}`),
      );
    }
    expect(fileSystem.files.size).toBeLessThanOrEqual(128);
    expect(fileSystem.files.has(paths[131])).toBe(true);
    const first = [...fileSystem.files.keys()][0];
    fileSystem.sizes.set(first, 70 * 1024 * 1024);
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await downloadSheetImage('https://example.test/size-trigger.png');
    expect(fileSystem.files.has(first)).toBe(false);
  });

  it('批量释放超限图片只补扫一次，活跃图片保持可读', async () => {
    await jest.isolateModulesAsync(async () => {
      const cache = jest.requireActual<typeof import('@/src/services/sheet-images')>(
        '@/src/services/sheet-images',
      );
      const fs = jest.requireMock('expo-file-system') as typeof fileSystem & {
        File: { prototype: { info: () => unknown; size: number } };
      };
      const info = jest.spyOn(fs.File.prototype, 'info');
      jest.spyOn(fs.File.prototype, 'size', 'get').mockReturnValue(4 * 1024 * 1024);
      const releases: (() => void)[] = [];
      for (let i = 0; i < 24; i++) {
        await cache.downloadSheetImage(`https://example.test/batch-${i}.png`, undefined, false, {
          accountId: 'batch',
          retain: (release) => releases.push(release),
        });
      }
      expect(fs.files.size).toBe(24);
      expect(info.mock.calls.length).toBeLessThanOrEqual(18);
      info.mockClear();
      releases.forEach((release) => release());
      expect(info).toHaveBeenCalledTimes(24);
      expect(fs.files.size).toBeLessThanOrEqual(16);
    });
  });

  it('holds an expired image while it is in use and prunes the file after release', async () => {
    const owner = 'fictional-reader';
    let release!: () => void;
    const url = 'https://example.test/pinned.png';
    const path = await downloadSheetImage(url, undefined, false, {
      accountId: owner,
      retain: (value) => {
        release = value;
      },
    });
    const now = Date.now() + 180_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    fileSystem.modified.set(path, now - 8 * 24 * 60 * 60 * 1000);
    await downloadSheetImage('https://example.test/sweep-trigger.png');
    expect(fileSystem.files.has(path)).toBe(true);
    release();
    expect(fileSystem.files.has(path)).toBe(false);
    clock.mockRestore();
  });

  it('refreshes into a new local file while another view still holds the old copy', async () => {
    const url = 'https://example.test/secure/reload-pinned.png';
    const accountId = 'fictional-refresh';
    let releaseOld!: () => void;
    const original = await fetchSheetImage(url, reportHeaders, false, false, {
      accountId,
      retain: (release) => {
        releaseOld = release;
      },
    });
    const reusable = { accountId, retain: (release: () => void) => release() };
    const refreshed = await fetchSheetImage(url, reportHeaders, true, false, reusable);
    expect(refreshed).not.toBe(original);
    expect(fileSystem.files.has(original)).toBe(true);
    await expect(fetchSheetImage(url, reportHeaders, false, false, reusable)).resolves.toBe(
      refreshed,
    );
    expect(nativeFetch).toHaveBeenCalledTimes(2);
    releaseOld();
    expect(fileSystem.files.has(original)).toBe(false);
    expect(fileSystem.files.has(refreshed)).toBe(true);
  });

  it('cleans only the removed account and keeps a late download out of its cache', async () => {
    const removed = { accountId: 'fictional-removed', retain: (release: () => void) => release() };
    const other = { accountId: 'fictional-other', retain: (release: () => void) => release() };
    const url = 'https://example.test/secure/account.png';
    const first = await fetchSheetImage(url, reportHeaders, false, false, removed);
    const second = await fetchSheetImage(url, reportHeaders, false, false, other);
    expect(first).not.toBe(second);

    let respond!: (value: Response) => void;
    let notify!: () => void;
    const started = new Promise<void>((resolve) => {
      notify = resolve;
    });
    nativeFetch.mockImplementationOnce(() => {
      notify();
      return new Promise<Response>((resolve) => {
        respond = resolve;
      });
    });
    const late = fetchSheetImage(`${url}?late`, reportHeaders, false, false, removed);
    const rejected = expect(late).rejects.toThrow(sheetImageFailureMessage);
    await started;
    await removeSheetImageCacheForAccount(removed.accountId);
    expect(fileSystem.files.has(first)).toBe(false);
    respond(new Response('fictional image'));
    await rejected;
    expect([...fileSystem.files.keys()]).toEqual([second]);
    await expect(fetchSheetImage(url, reportHeaders, false, false, removed)).rejects.toThrow(
      sheetImageFailureMessage,
    );
  });

  it('aborts the isolated download only after the last preview releases it', async () => {
    const url = 'https://example.test/secure/shared.png';
    let started!: (signal: AbortSignal) => void;
    const request = new Promise<AbortSignal>((resolve) => {
      started = resolve;
    });
    nativeFetch.mockImplementationOnce((_url, { signal }: RequestInit) => {
      started(signal!);
      return new Promise<Response>((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      });
    });
    const first = new AbortController();
    const second = new AbortController();
    const preview = (signal: AbortSignal) =>
      expect(
        fetchSheetImage(url, reportHeaders, false, false, {
          signal,
          retain: (release) => release(),
        }),
      ).rejects.toThrow(sheetImageFailureMessage);
    const left = preview(first.signal);
    const transportSignal = await request;
    const right = preview(second.signal);
    await new Promise((resolve) => setTimeout(resolve, 0));
    first.abort();
    expect(transportSignal.aborted).toBe(false);
    second.abort();
    expect(transportSignal.aborted).toBe(true);
    await Promise.all([left, right]);
    expect(nativeFetch).toHaveBeenCalledTimes(1);
  });
});
