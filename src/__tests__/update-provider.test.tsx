/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { UpdateProvider, useUpdates } from '../update-provider';
import {
  MissingUpdateFileError,
  UpdateInstallPermissionError,
  type UpdateCheckResult,
  type UpdateRelease,
} from '../services/updates';

type Root = { render: (node: ReactNode) => void; unmount: () => void };
const { createRoot } = jest.requireActual<{ createRoot: (element: Element) => Root }>(
  'react-dom/client',
);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mockCheck = jest.fn();
const mockDownload = jest.fn();
const mockInstall = jest.fn();
const mockMarkdown = jest.fn();
const mockLoadMarkdown = jest.fn();
jest.mock('react-native-markdown-display', () => {
  mockLoadMarkdown();
  return {
    __esModule: true,
    default: function Markdown({ children }: { children: string }) {
      mockMarkdown(children);
      return <span>{children}</span>;
    },
  };
});
jest.mock('../services/updates', () => ({
  ...jest.requireActual('../services/updates'),
  checkForUpdate: (...args: unknown[]) => mockCheck(...args),
  downloadUpdate: (...args: unknown[]) => mockDownload(...args),
  getCurrentVersion: () => '1.0.0',
  installUpdate: (...args: unknown[]) => mockInstall(...args),
  shouldPromptForRelease: () => true,
}));
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null }));
jest.mock('react-native', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return { Platform: { OS: 'android' }, ScrollView: Box, Text: Box, View: Box };
});
jest.mock('react-native-paper', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ActivityIndicator: () => null,
    Button: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
      <button onClick={onPress}>{children}</button>
    ),
    Dialog: Object.assign(Box, { Title: Box, Content: Box, Actions: Box, ScrollArea: Box }),
    Divider: () => null,
    Portal: Box,
    ProgressBar: () => null,
    Text: Box,
    useTheme: () => ({ colors: { onSurface: '#000' } }),
  };
});

const installedVersion = '1.0.0';
const release: UpdateRelease = {
  version: '1.1.0',
  tag: 'v1.1.0',
  title: 'Test release',
  notes: 'Test notes',
  apkName: 'MagicMirror-1.1.0-arm64-v8a-signed.apk',
  apkUrl: 'https://example.invalid/test.apk',
  apkSize: 10,
  checksum: 'fictional-a',
};
const downloadedUri = 'file:///test/update.apk';
let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  expect(mockLoadMarkdown).not.toHaveBeenCalled();
});

it('offers a new verified download when the cached APK disappears', async () => {
  await openRelease();
  await click('下载');
  mockInstall.mockRejectedValueOnce(new MissingUpdateFileError());
  await click('安装');
  expect(button('打开安装权限')).toBeUndefined();
  expect(button('安装')).toBeUndefined();
  await click('重新下载');
  expect(mockDownload).toHaveBeenCalledTimes(2);
  expect(button('安装')).toBeDefined();
});

function CheckButton() {
  const { checking, checkForUpdates } = useUpdates();
  return (
    <button onClick={() => void checkForUpdates()} aria-busy={checking}>
      手动检查
    </button>
  );
}

beforeEach(async () => {
  mockCheck.mockReset().mockResolvedValue({ currentVersion: installedVersion });
  mockDownload.mockReset().mockResolvedValue(downloadedUri);
  mockInstall.mockReset().mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await renderProvider();
});

async function renderProvider() {
  await act(async () =>
    root.render(
      <UpdateProvider>
        <CheckButton />
      </UpdateProvider>,
    ),
  );
}

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function button(label: string) {
  return [...container.querySelectorAll('button')].find((item) => item.textContent === label);
}

async function click(label: string) {
  await act(async () => button(label)!.click());
}

async function openRelease(value = release) {
  mockCheck.mockResolvedValueOnce({ currentVersion: installedVersion, release: value });
  await click('手动检查');
}

it('keeps an automatic no-update result silent', () => {
  expect(mockCheck).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain('当前已是最新版本');
  expect(button('关闭')).toBeUndefined();
});

it.each([
  ['no-compatible-apk', '暂无适配本设备的安装包'],
  ['missing-checksum', '安装包缺少校验信息'],
] as const)('reports %s after a manual check only', async (reason, message) => {
  await act(async () => root.unmount());
  root = createRoot(container);
  mockCheck.mockClear().mockResolvedValue({
    currentVersion: installedVersion,
    unavailable: { version: '1.1.0', reason },
  });
  await renderProvider();
  expect(mockCheck).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain(message);

  await click('手动检查');
  expect(container.textContent).toContain('新版本 1.1.0');
  expect(container.textContent).toContain(message);
  expect(container.textContent).not.toContain('当前已是最新版本');
  expect(button('下载')).toBeUndefined();
  expect(button('关闭')).toBeDefined();
});

it('joins a startup check when the user checks manually, and shows the result once', async () => {
  await act(async () => root.unmount());
  root = createRoot(container);
  let finish!: (result: UpdateCheckResult) => void;
  const pending = new Promise<UpdateCheckResult>((resolve) => {
    finish = resolve;
  });
  mockCheck.mockClear().mockReturnValueOnce(pending);
  await renderProvider();
  expect(button('手动检查')?.getAttribute('aria-busy')).toBe('false');
  await click('手动检查');
  await click('手动检查');
  expect(button('手动检查')?.getAttribute('aria-busy')).toBe('true');
  expect(mockCheck).toHaveBeenCalledTimes(1);
  await act(async () => finish({ currentVersion: installedVersion }));
  expect(button('手动检查')?.getAttribute('aria-busy')).toBe('false');
  expect(container.textContent).toContain(`当前已是最新版本 ${installedVersion}`);
  expect(mockCheck).toHaveBeenCalledTimes(1);
});

it.each([false, true])('retries checking after a check failure (old APK: %s)', async (oldApk) => {
  if (oldApk) {
    await openRelease();
    await click('下载');
    await click('关闭');
  }
  mockCheck
    .mockRejectedValueOnce(new Error('检查失败'))
    .mockRejectedValueOnce(new Error('备用源失败'));
  await click('手动检查');
  expect(container.textContent).toContain('检查失败');
  mockCheck.mockClear();
  mockDownload.mockClear();
  await click('重试');
  expect(mockCheck).toHaveBeenCalledTimes(1);
  expect(mockDownload).not.toHaveBeenCalled();
  expect(mockInstall).not.toHaveBeenCalled();
  expect(container.textContent).toContain(`当前已是最新版本 ${installedVersion}`);
});

it('retries only the download after both sources fail, then only installation if it fails', async () => {
  await openRelease();
  mockDownload
    .mockRejectedValueOnce(new Error('下载失败'))
    .mockRejectedValueOnce(new Error('备用源失败'));
  await click('下载');
  expect(container.textContent).toContain('下载失败');
  mockCheck.mockClear();
  await click('重试');
  expect(mockDownload).toHaveBeenCalledTimes(3);
  expect(mockCheck).not.toHaveBeenCalled();
  mockInstall.mockRejectedValueOnce(new UpdateInstallPermissionError());
  await click('安装');
  expect(button('打开安装权限')).toBeDefined();
  await click('重试');
  expect(mockInstall).toHaveBeenCalledTimes(2);
  expect(mockInstall).toHaveBeenLastCalledWith(downloadedUri);
  expect(mockDownload).toHaveBeenCalledTimes(3);
  expect(button('重试')).toBeUndefined();
});

it('waits for APK verification even after the native download reports 100 percent', async () => {
  mockMarkdown.mockClear();
  await openRelease();
  let verified!: (uri: string) => void;
  const pending = new Promise<string>((resolve) => {
    verified = resolve;
  });
  let report!: (value: number) => void;
  mockDownload.mockImplementationOnce((_release, progress: (value: number) => void) => {
    report = progress;
    return pending;
  });
  await click('下载');
  await act(async () => report(0.5));
  expect(container.textContent).toContain('已下载 50%');
  await act(async () => report(1));
  expect(container.textContent).toContain('正在校验更新包');
  expect(button('安装')).toBeUndefined();
  expect(button('关闭')).toBeUndefined();
  mockCheck.mockClear();
  await click('手动检查');
  expect(mockCheck).not.toHaveBeenCalled();
  await act(async () => verified(downloadedUri));
  expect(button('安装')).toBeDefined();
  expect(mockMarkdown).toHaveBeenCalledTimes(1);
  expect(mockLoadMarkdown).toHaveBeenCalledTimes(1);
  expect(mockMarkdown).toHaveBeenCalledWith(release.notes);
});

it.each([
  { ...release, version: '1.2.0', apkName: 'MagicMirror-1.2.0-arm64-v8a-signed.apk' },
  { ...release, checksum: 'fictional-b' },
])(
  'offers a new download when the installable asset changes to $version / $checksum',
  async (next) => {
    await openRelease();
    await click('下载');
    await click('关闭');
    await openRelease({ ...release });
    expect(button('安装')).toBeDefined();
    await click('关闭');
    await openRelease(next);
    expect(button('安装')).toBeUndefined();
    expect(button('下载')).toBeDefined();
    expect(mockInstall).not.toHaveBeenCalled();
  },
);
