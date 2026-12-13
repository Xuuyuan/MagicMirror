import { useState, useSyncExternalStore } from 'react';
import { Platform, View } from 'react-native';
import { Button } from 'react-native-paper';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import {
  clearDiagnostics,
  diagnosticSnapshot,
  droppedDiagnostics,
  diagnosticGeneration,
  subscribeDiagnosticReset,
} from './services/diagnostics';
import { useAppStore } from './state/app';

const diagnosticBuild = '20261004-clean-1';

export function DiagnosticButton() {
  const debugMode = useAppStore((state) => state.debugMode);
  const generation = useSyncExternalStore(
    subscribeDiagnosticReset,
    diagnosticGeneration,
    diagnosticGeneration,
  );
  return debugMode ? <CaptureControls key={generation} /> : null;
}

function CaptureControls() {
  const [message, setMessage] = useState('');
  const [batch, setBatch] = useState<{
    text: string;
    offset: number;
    part: number;
    dropped: number;
  }>();
  async function copy() {
    try {
      const dropped = batch?.dropped ?? droppedDiagnostics();
      const text =
        batch?.text ??
        JSON.stringify({
          build: diagnosticBuild,
          appVersion: Constants.expoConfig?.version,
          os: Platform.OS,
          osVersion: Platform.Version,
          dropped,
          events: diagnosticSnapshot(),
        });
      // 每次复制同一份快照的连续片段，避免 Android 剪贴板单次传输过大。
      const offset = batch?.offset ?? 0;
      const part = batch?.part ?? 1;
      let end = Math.min(offset + 200000, text.length);
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      if ((await Clipboard.setStringAsync(text.slice(offset, end))) === false) throw new Error();
      const more = end < text.length;
      setBatch(more ? { text, offset: end, part: part + 1, dropped } : undefined);
      const warning = dropped ? '（已移除 ' + dropped + ' 条旧记录）' : '';
      setMessage(
        (more
          ? `第 ${part} 段已复制，粘贴后点此复制下一段`
          : part > 1
            ? `已复制最后一段（共 ${part} 段）`
            : '已复制调试信息') + warning,
      );
    } catch {
      setMessage('复制失败，点击重试');
    }
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
      <Button icon="content-copy" onPress={() => void copy()}>
        {message || '复制调试信息'}
      </Button>
      <Button icon="delete-outline" onPress={clearDiagnostics}>
        清除调试信息
      </Button>
    </View>
  );
}
