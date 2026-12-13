import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Linking, Platform, ScrollView, View } from 'react-native';
import {
  ActivityIndicator,
  Button,
  Dialog,
  Divider,
  Portal,
  ProgressBar,
  Text,
  useTheme,
} from 'react-native-paper';
import {
  checkForUpdate,
  downloadUpdate,
  getCurrentVersion,
  installUpdate,
  MissingUpdateFileError,
  UpdateInstallPermissionError,
  shouldPromptForRelease,
  type UpdateReleaseNotes,
  type UpdateRelease,
  type UpdateUnavailable,
} from '@/src/services/updates';

const STORAGE_KEY = 'magicmirror.update.v1';
const UNKNOWN_SOURCES_ACTION = 'android.settings.MANAGE_UNKNOWN_APP_SOURCES';
// Dialog.Actions 给直接子元素注入 compact，把按钮压成 auto 最小宽度；恢复库默认的 64 使“下载”和“安装”等宽。
const ACTION_MIN_WIDTH = 64;
// 更新日志可能很长，限制高度让弹窗高度稳定，内容在框内滚动。
const NOTES_MAX_HEIGHT = 140;
type UpdateState = { ignoredVersion?: string };
type UpdateFailure = {
  stage: 'check' | 'download' | 'install' | 'missing-apk';
  message: string;
  permission?: boolean;
};
type DownloadedApk = { assetKey: string; uri: string };
type UpdateCheck = { manual: boolean; completion: Promise<void> };
type UpdateContextValue = { checking: boolean; checkForUpdates: () => Promise<void> };
const UpdateContext = createContext<UpdateContextValue | null>(null);

function releaseAssetKey(release: UpdateRelease): string {
  return JSON.stringify([
    release.version,
    release.apkName,
    release.apkUrl,
    release.apkSize,
    release.checksum,
    release.checksumUrl,
  ]);
}

const ReleaseNotes = memo(function ReleaseNotes({ notes }: { notes: string }) {
  const theme = useTheme();
  type MarkdownModule = typeof import('react-native-markdown-display');
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- 仅在首次展示更新说明时初始化 Markdown 解析器
  const { default: Markdown } = require('react-native-markdown-display') as MarkdownModule;
  return (
    <Markdown style={{ body: { color: theme.colors.onSurface, fontSize: 14 } }}>{notes}</Markdown>
  );
});

async function loadState(): Promise<UpdateState> {
  try {
    const SecureStore = await import('expo-secure-store');
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    const value: unknown = raw ? JSON.parse(raw) : {};
    return typeof value === 'object' && value !== null ? (value as UpdateState) : {};
  } catch {
    return {};
  }
}

async function saveState(state: UpdateState): Promise<void> {
  const SecureStore = await import('expo-secure-store');
  await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(state));
}

async function checkWithFallback() {
  try {
    return await checkForUpdate();
  } catch (mirrorError) {
    try {
      return await checkForUpdate(getCurrentVersion(), '');
    } catch {
      throw mirrorError;
    }
  }
}

export function useUpdates(): UpdateContextValue {
  const value = useContext(UpdateContext);
  if (!value) throw new Error('useUpdates must be used inside UpdateProvider');
  return value;
}

export function UpdateProvider({ children }: { children: ReactNode }) {
  const [checking, setChecking] = useState(false);
  const [release, setRelease] = useState<UpdateRelease>();
  const [currentRelease, setCurrentRelease] = useState<UpdateReleaseNotes>();
  const [currentVersion, setCurrentVersion] = useState(getCurrentVersion);
  const [latestVersion, setLatestVersion] = useState<string>();
  const [unavailable, setUnavailable] = useState<UpdateUnavailable>();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState<UpdateFailure>();
  const [downloadedApk, setDownloadedApk] = useState<DownloadedApk>();
  const [installing, setInstalling] = useState(false);
  const running = useRef(false);
  const checkingRequest = useRef<UpdateCheck>(undefined);
  const mounted = useRef(false);
  const apk =
    release && downloadedApk?.assetKey === releaseAssetKey(release) ? downloadedApk : undefined;
  const downloading = progress !== undefined;
  const busy = checking || downloading || installing;

  const check = useCallback((manual: boolean): Promise<void> => {
    const pending = checkingRequest.current;
    if (running.current && !pending) return Promise.resolve();
    if (manual && !pending?.manual) {
      setChecking(true);
      setError(undefined);
      setLatestVersion(undefined);
      setUnavailable(undefined);
    }
    if (pending) {
      if (manual) pending.manual = true;
      return pending.completion;
    }
    const request: UpdateCheck = { manual, completion: Promise.resolve() };
    checkingRequest.current = request;
    running.current = true;
    request.completion = (async () => {
      try {
        const result = await checkWithFallback();
        if (!mounted.current) return;
        if (!result.release && !request.manual) return;
        const ignoredVersion =
          result.release && !request.manual ? (await loadState()).ignoredVersion : undefined;
        if (!mounted.current) return;
        if (
          result.release &&
          !shouldPromptForRelease(result.release.version, ignoredVersion, request.manual)
        )
          return;
        const assetKey = result.release ? releaseAssetKey(result.release) : undefined;
        setDownloadedApk((previous) => (previous?.assetKey === assetKey ? previous : undefined));
        setCurrentVersion(result.currentVersion);
        if (request.manual) setCurrentRelease(result.currentRelease);
        setLatestVersion(result.release || result.unavailable ? undefined : result.currentVersion);
        setUnavailable(result.unavailable);
        setRelease(result.release);
        setVisible(true);
      } catch (checkError) {
        if (!mounted.current || !request.manual) return;
        setError({
          stage: 'check',
          message: checkError instanceof Error ? checkError.message : '检查更新失败，请稍后重试。',
        });
        setVisible(true);
      } finally {
        checkingRequest.current = undefined;
        running.current = false;
        if (mounted.current && request.manual) setChecking(false);
      }
    })();
    return request.completion;
  }, []);

  const checkForUpdates = useCallback(() => check(true), [check]);
  useEffect(() => {
    mounted.current = true;
    void check(false);
    return () => {
      mounted.current = false;
    };
  }, [check]);

  async function ignoreVersion() {
    if (!release) return;
    await saveState({ ignoredVersion: release.version });
    setVisible(false);
    setRelease(undefined);
    setCurrentRelease(undefined);
    setLatestVersion(undefined);
    setError(undefined);
  }

  async function install() {
    if (!apk || running.current) return;
    if (Platform.OS !== 'android') {
      setError({ stage: 'install', message: '当前版本只支持 Android 安装更新。' });
      return;
    }
    running.current = true;
    setInstalling(true);
    setError(undefined);
    try {
      await installUpdate(apk.uri);
    } catch (failure) {
      if (failure instanceof MissingUpdateFileError) {
        setDownloadedApk(undefined);
        setError({ stage: 'missing-apk', message: failure.message });
      } else {
        const permission = failure instanceof UpdateInstallPermissionError;
        setError({
          stage: 'install',
          permission,
          message: permission
            ? '系统未允许安装此应用，请打开安装权限后重试。'
            : '无法打开系统安装程序，请稍后重试。',
        });
      }
    } finally {
      running.current = false;
      setInstalling(false);
    }
  }

  async function openInstallSettings() {
    if (Platform.OS !== 'android') return;
    try {
      const IntentLauncher = await import('expo-intent-launcher');
      await IntentLauncher.startActivityAsync(UNKNOWN_SOURCES_ACTION, {
        data: 'package:com.magicmirror.app',
      });
    } catch {
      await Linking.openSettings();
    }
  }

  async function download() {
    if (!release || running.current) return;
    running.current = true;
    setError(undefined);
    setProgress(0);
    setDownloadedApk(undefined);
    let acceptProgress = true;
    const reportProgress = (value: number) => {
      if (acceptProgress) setProgress(value);
    };
    try {
      let uri: string;
      try {
        uri = await downloadUpdate(release, reportProgress);
      } catch (mirrorError) {
        try {
          reportProgress(0);
          uri = await downloadUpdate(release, reportProgress, '');
        } catch {
          throw mirrorError;
        }
      }
      setDownloadedApk({ assetKey: releaseAssetKey(release), uri });
    } catch (downloadError) {
      setError({
        stage: 'download',
        message: downloadError instanceof Error ? downloadError.message : '下载更新失败，请重试。',
      });
    } finally {
      acceptProgress = false;
      running.current = false;
      setProgress(undefined);
    }
  }

  function retry() {
    switch (error?.stage) {
      case 'check':
        return checkForUpdates();
      case 'download':
      case 'missing-apk':
        return download();
      case 'install':
        return install();
    }
  }

  const value = useMemo(() => ({ checking, checkForUpdates }), [checking, checkForUpdates]);
  return (
    <UpdateContext.Provider value={value}>
      {children}
      {visible ? (
        <Portal>
          <Dialog
            visible
            onDismiss={() => {
              if (!busy) setVisible(false);
            }}
          >
            <Dialog.Title>
              {error
                ? '更新失败'
                : checking || latestVersion || unavailable
                  ? '检查更新'
                  : downloading
                    ? '正在下载更新'
                    : '发现新版本'}
            </Dialog.Title>
            <Dialog.Content>
              {error ? (
                <Text>{error.message}</Text>
              ) : checking ? (
                <ActivityIndicator />
              ) : unavailable ? (
                <Text>
                  {unavailable.reason === 'no-compatible-apk'
                    ? `新版本 ${unavailable.version} 暂无适配本设备的安装包。`
                    : `新版本 ${unavailable.version} 的安装包缺少校验信息，暂无法下载。`}
                </Text>
              ) : latestVersion ? (
                <View style={{ gap: 8 }}>
                  <Text>当前已是最新版本 {latestVersion}</Text>
                  <Divider />
                  <Text>更新日志</Text>
                  <Dialog.ScrollArea style={{ marginBottom: 0, paddingHorizontal: 0 }}>
                    <ScrollView style={{ maxHeight: NOTES_MAX_HEIGHT }}>
                      <ReleaseNotes notes={currentRelease?.notes ?? '暂无更新日志。'} />
                    </ScrollView>
                  </Dialog.ScrollArea>
                </View>
              ) : release ? (
                <View style={{ gap: 8 }}>
                  <Text>当前版本 {currentVersion}</Text>
                  <Text>可更新至 {release.version}</Text>
                  <Divider />
                  <Text>更新日志</Text>
                  <Dialog.ScrollArea style={{ marginBottom: 0, paddingHorizontal: 0 }}>
                    <ScrollView style={{ maxHeight: NOTES_MAX_HEIGHT }}>
                      <ReleaseNotes notes={release.notes} />
                    </ScrollView>
                  </Dialog.ScrollArea>
                  {downloading || apk ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ flex: 1 }}>
                        <ProgressBar progress={apk ? 1 : progress} />
                      </View>
                      <Text>
                        {apk
                          ? '下载完成'
                          : (progress ?? 0) >= 1
                            ? '正在校验更新包…'
                            : `已下载 ${Math.round((progress ?? 0) * 100)}%`}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={{ alignItems: 'center' }}>
                  <ActivityIndicator />
                </View>
              )}
            </Dialog.Content>
            <Dialog.Actions>
              {error?.permission && apk && Platform.OS === 'android' ? (
                <Button onPress={() => void openInstallSettings()}>打开安装权限</Button>
              ) : null}
              {error ? (
                <Button onPress={() => void retry()}>
                  {error.stage === 'missing-apk' ? '重新下载' : '重试'}
                </Button>
              ) : null}
              {!error && !busy ? <Button onPress={() => setVisible(false)}>关闭</Button> : null}
              {!error && !busy && release && !apk ? (
                <Button onPress={() => void ignoreVersion()}>忽略本版本</Button>
              ) : null}
              {!error && !busy && release && !apk ? (
                <Button
                  mode="contained"
                  style={{ minWidth: ACTION_MIN_WIDTH }}
                  onPress={() => void download()}
                >
                  下载
                </Button>
              ) : null}
              {!error && !busy && apk ? (
                <Button
                  mode="contained"
                  style={{ minWidth: ACTION_MIN_WIDTH }}
                  onPress={() => void install()}
                >
                  安装
                </Button>
              ) : null}
            </Dialog.Actions>
          </Dialog>
        </Portal>
      ) : null}
    </UpdateContext.Provider>
  );
}
