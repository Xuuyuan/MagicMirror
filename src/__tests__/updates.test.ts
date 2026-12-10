import {
  checkForUpdate,
  compareVersions,
  downloadUpdate,
  getDeviceAbis,
  getReleaseApiUrl,
  selectArchitectureAsset,
  shouldPromptForRelease,
  updateAssetPattern,
  type UpdateRelease,
} from '@/src/services/updates';

const { createHash } = jest.requireActual<{
  createHash(algorithm: 'sha256'): { update(data: Uint8Array): { digest(format: 'hex'): string } };
}>('node:crypto');

jest.mock('expo-constants', () => ({ expoConfig: { version: '1.0.0-beta.7' } }));
const mockTransfer = jest.fn();
const mockOpen = jest.fn();
const mockRead = jest.fn();
const mockClose = jest.fn();
const mockDelete = jest.fn();
const mockApk = Uint8Array.from({ length: 530_017 }, (_, index) => index % 251);
const apkDigest = createHash('sha256').update(mockApk).digest('hex');
jest.mock('@/src/services/apk-runtime', () => ({
  loadApkRuntime: async () => ({
    Paths: { cache: {} },
    FileMode: { ReadOnly: 'r' },
    createSha256: jest.requireActual('node-forge/lib/sha256').create,
    binary: jest.requireActual('node-forge/lib/util').binary,
    File: class {
      uri: string;
      exists = false;
      constructor(_directory: unknown, name: string) {
        this.uri = `file:///cache/${name}`;
      }
      static createDownloadTask(url: string, destination: { exists: boolean }) {
        mockTransfer(url);
        return {
          downloadAsync: async () => {
            destination.exists = true;
            return destination;
          },
        };
      }
      delete() {
        mockDelete();
        this.exists = false;
      }
      open(mode: string) {
        mockOpen(mode);
        let offset = 0;
        return {
          readBytes(size: number) {
            mockRead(size);
            const chunk = mockApk.subarray(offset, offset + size);
            offset += chunk.length;
            return chunk;
          },
          close: mockClose,
        };
      }
    },
  }),
}));
jest.mock('expo-file-system/legacy', () => ({ getContentUriAsync: jest.fn() }));

const mockDeviceState: { abis: string[] | null } = { abis: ['arm64-v8a', 'armeabi-v7a'] };
jest.mock('expo-device', () => ({
  get supportedCpuArchitectures() {
    return mockDeviceState.abis;
  },
}));

const architectureGroups = ['arm64-v8a', 'x86_64', 'all'];

// 每次请求都要给一个全新的 Response，复用同一个实例时 body 只能读一次。
const mockReleases = (...releases: unknown[]) =>
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify(releases), { status: 200 }));

const release = (tag_name: string, prerelease: boolean, name = tag_name) => {
  const version = tag_name.replace(/^v/, '');
  return {
    tag_name,
    name,
    body: `notes-${tag_name}`,
    draft: false,
    prerelease,
    published_at: '2026-10-12T00:00:00Z',
    assets: [
      ...architectureGroups.map((group) => ({
        name: `MagicMirror-${version}-${group}-signed.apk`,
        size: 10,
        browser_download_url: `https://github.com/Xuuyuan/MagicMirror/releases/download/${tag_name}/${group}.apk`,
        digest: `SHA256:${apkDigest.toUpperCase()}`,
      })),
      {
        name: 'SHA256SUMS.txt',
        size: 1,
        browser_download_url: `https://github.com/Xuuyuan/MagicMirror/releases/download/${tag_name}/SHA256SUMS.txt`,
      },
    ],
  };
};

describe('update service', () => {
  beforeEach(() => {
    mockDeviceState.abis = ['arm64-v8a', 'armeabi-v7a'];
    jest.clearAllMocks();
  });
  afterEach(() => jest.restoreAllMocks());

  it('compares stable and prerelease versions in release order', () => {
    expect(compareVersions('1.0.0-beta.7', '1.0.0-beta.6')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0-beta.7')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-beta.7', '1.0.0')).toBeLessThan(0);
  });

  it('accepts the published APK naming contract', () => {
    for (const group of architectureGroups)
      expect(updateAssetPattern.test(`MagicMirror-1.0.0-beta.8-${group}-signed.apk`)).toBe(true);
    expect(updateAssetPattern.test('MagicMirror-1.0.0-beta.8-signed.apk')).toBe(false);
    expect(updateAssetPattern.test('MagicMirror-1.0.0-beta.8-debug.apk')).toBe(false);
  });

  it('reads the device architectures from expo-device, treating an unknown device as empty', () => {
    mockDeviceState.abis = ['x86_64', 'arm64-v8a'];
    expect(getDeviceAbis()).toEqual(['x86_64', 'arm64-v8a']);
    mockDeviceState.abis = null;
    expect(getDeviceAbis()).toEqual([]);
  });

  it('picks the asset matching the device architecture, then the universal fallback', () => {
    const assets = release('v1.0.0-beta.8', true).assets;
    expect(selectArchitectureAsset(assets, '1.0.0-beta.8', ['x86_64', 'arm64-v8a'])?.name).toBe(
      'MagicMirror-1.0.0-beta.8-x86_64-signed.apk',
    );
    expect(selectArchitectureAsset(assets, '1.0.0-beta.8', ['arm64-v8a'])?.name).toBe(
      'MagicMirror-1.0.0-beta.8-arm64-v8a-signed.apk',
    );
    expect(selectArchitectureAsset(assets, '1.0.0-beta.8', ['armeabi-v7a', 'armeabi'])?.name).toBe(
      'MagicMirror-1.0.0-beta.8-all-signed.apk',
    );
    expect(selectArchitectureAsset(assets, '1.0.0-beta.8', [])?.name).toBe(
      'MagicMirror-1.0.0-beta.8-all-signed.apk',
    );
    expect(selectArchitectureAsset(assets, '1.0.0-beta.9', ['arm64-v8a'])).toBeUndefined();
  });

  it('only bypasses an ignored version for manual checks', () => {
    expect(shouldPromptForRelease('1.0.0-beta.8', '1.0.0-beta.8')).toBe(false);
    expect(shouldPromptForRelease('1.0.0-beta.9', '1.0.0-beta.8')).toBe(true);
    expect(shouldPromptForRelease('1.0.0-beta.8', '1.0.0-beta.8', true)).toBe(true);
  });

  it('checks the newest beta when the installed version is beta', async () => {
    const fetch = mockReleases(release('v1.0.0-beta.8', true), release('v1.0.0-beta.7', true));
    await expect(checkForUpdate('1.0.0-beta.7', 'https://gh-proxy.org')).resolves.toMatchObject({
      release: { version: '1.0.0-beta.8', notes: 'notes-v1.0.0-beta.8', checksum: apkDigest },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(getReleaseApiUrl('')).toBe(
      'https://api.github.com/repos/Xuuyuan/MagicMirror/releases?per_page=20',
    );
  });

  it('offers the package built for the device architecture', async () => {
    mockDeviceState.abis = ['x86_64', 'arm64-v8a', 'x86', 'armeabi-v7a'];
    mockReleases(release('v1.0.0-beta.8', true));
    await expect(checkForUpdate('1.0.0-beta.7', '')).resolves.toMatchObject({
      release: { apkName: 'MagicMirror-1.0.0-beta.8-x86_64-signed.apk' },
    });
  });

  it('offers the universal package when the device architecture is unknown or unpublished', async () => {
    mockReleases(release('v1.0.0-beta.8', true));
    mockDeviceState.abis = ['armeabi-v7a'];
    await expect(checkForUpdate('1.0.0-beta.7', '')).resolves.toMatchObject({
      release: { apkName: 'MagicMirror-1.0.0-beta.8-all-signed.apk' },
    });
    mockDeviceState.abis = null;
    await expect(checkForUpdate('1.0.0-beta.7', '')).resolves.toMatchObject({
      release: { apkName: 'MagicMirror-1.0.0-beta.8-all-signed.apk' },
    });
  });

  it('does not select prerelease assets for a stable installation', async () => {
    mockReleases(release('v1.0.0-beta.8', true), release('v1.0.0', false));
    await expect(checkForUpdate('1.0.0', 'https://gh-proxy.org')).resolves.toMatchObject({
      release: undefined,
    });
  });

  it('reports a newer release without an APK for the device', async () => {
    const metadata = release('v1.1.0', false);
    metadata.assets = metadata.assets.filter(({ name }) => !/arm64|all-signed/.test(name));
    mockReleases(metadata, release('v1.0.0', false));
    const update = await checkForUpdate('1.0.0', '');
    expect(update.release).toBeUndefined();
    expect(update.unavailable).toEqual({ version: '1.1.0', reason: 'no-compatible-apk' });
    expect(update.currentRelease?.version).toBe('1.0.0');
  });

  it('distinguishes missing integrity metadata and can offer an installable earlier release', async () => {
    const metadata = release('v1.2.0', false);
    metadata.assets = metadata.assets
      .filter(({ name }) => name.endsWith('.apk'))
      .map((asset) => ({ ...asset, digest: 'sha256:invalid' }));
    mockReleases(metadata);
    const update = await checkForUpdate('1.0.0', '');
    expect(update.release).toBeUndefined();
    expect(update.unavailable).toEqual({ version: '1.2.0', reason: 'missing-checksum' });

    mockReleases(metadata, release('v1.1.0', false));
    const installable = await checkForUpdate('1.0.0', '');
    expect(installable.release?.version).toBe('1.1.0');
    expect(installable.unavailable).toBeUndefined();
  });

  it('offers a verifiable universal APK if the preferred APK has no checksum', async () => {
    const metadata = release('v1.1.0', false);
    metadata.assets = metadata.assets
      .filter(({ name }) => name.endsWith('.apk'))
      .map((asset) => (asset.name.includes('arm64') ? { ...asset, digest: 'bad' } : asset));
    mockReleases(metadata);
    const update = await checkForUpdate('1.0.0', '');
    expect(update.release?.apkName).toBe('MagicMirror-1.1.0-all-signed.apk');
  });

  const candidate: UpdateRelease = {
    version: '1.1.0',
    tag: 'v1.1.0',
    title: 'Test release',
    notes: 'Test notes',
    apkName: 'MagicMirror-1.1.0-arm64-v8a-signed.apk',
    apkUrl: 'https://example.invalid/test.apk',
    apkSize: mockApk.length,
    checksumUrl: 'https://example.invalid/SHA256SUMS.txt',
  };

  it('leaves an invalid release digest for download preflight without fetching the checksum file yet', async () => {
    const metadata = release('v1.0.0-beta.8', true);
    metadata.assets[0] = { ...metadata.assets[0], digest: 'sha256:bad' };
    const fetch = mockReleases(metadata);
    const update = await checkForUpdate('1.0.0-beta.7', '');
    expect(update.release?.checksum).toBeUndefined();
    expect(update.release?.checksumUrl).toBeDefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([200, 404])(
    'rejects mirror checksum metadata (HTTP %s) before transfer and uses direct metadata on fallback',
    async (status) => {
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (String(url).startsWith('https://mirror.example/')) {
          const digest = status === 404 ? apkDigest : 'bad-digest';
          return new Response(`${digest}  ${candidate.apkName}\n`, { status });
        }
        return new Response(
          `${'f'.repeat(64)}  other.apk\r\n${apkDigest.toUpperCase()} *${candidate.apkName}\r\n`,
        );
      });
      await expect(downloadUpdate(candidate, jest.fn(), 'https://mirror.example')).rejects.toThrow(
        /SHA-256|HTTP 404/,
      );
      expect(mockTransfer).not.toHaveBeenCalled();
      expect(mockOpen).not.toHaveBeenCalled();
      const progress = jest.fn();
      await expect(downloadUpdate(candidate, progress, '')).resolves.toBe(
        `file:///cache/${candidate.apkName}`,
      );
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        `https://mirror.example/${candidate.checksumUrl}`,
        candidate.checksumUrl,
      ]);
      expect(mockTransfer).toHaveBeenCalledWith(candidate.apkUrl);
      expect(mockOpen).toHaveBeenCalledWith('r');
      expect(mockRead.mock.calls.length).toBeGreaterThan(1);
      expect(Math.max(...mockRead.mock.calls.map(([size]) => Number(size)))).toBeLessThan(
        mockApk.length,
      );
      expect(mockClose).toHaveBeenCalledTimes(1);
      expect(progress).toHaveBeenLastCalledWith(1);
    },
  );

  it('rejects a damaged package, closes the reader and removes the failed download', async () => {
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('unexpected request'));
    const progress = jest.fn();
    await expect(
      downloadUpdate({ ...candidate, checksum: 'f'.repeat(64) }, progress, ''),
    ).rejects.toThrow('更新包校验失败');
    expect(fetch).not.toHaveBeenCalled();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(mockDelete).toHaveBeenCalledTimes(1);
    expect(progress).not.toHaveBeenCalledWith(1);
  });

  it('does not carry a valid-looking but stale mirror checksum into the direct retry', async () => {
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => new Response(`${'f'.repeat(64)}  ${candidate.apkName}`))
      .mockImplementationOnce(async () => new Response(`${apkDigest}  ${candidate.apkName}`))
      .mockRejectedValue(new Error('unexpected request'));
    await expect(downloadUpdate(candidate, jest.fn(), 'https://mirror.example')).rejects.toThrow(
      '更新包校验失败',
    );
    expect(mockDelete).toHaveBeenCalledTimes(1);
    await expect(downloadUpdate(candidate, jest.fn(), '')).resolves.toBe(
      `file:///cache/${candidate.apkName}`,
    );
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `https://mirror.example/${candidate.checksumUrl}`,
      candidate.checksumUrl,
    ]);
  });
});
