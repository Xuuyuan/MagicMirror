import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button, Dialog, Portal, Text, TextInput } from 'react-native-paper';
import { BentoCard, SegmentedControl, StatusBanner, useBentoTheme } from '@/src/bento';
import { NavigationCard } from '@/src/navigation-card';
import { ScoreDisplaySettings } from '@/src/score-display-settings';
import { useAppStore } from '@/src/state/app';
import { spacing } from '@/src/theme';
import { Body, Header, Screen, showToast } from '@/src/ui';

// 字段名刻意用 color 而非 value：reanimated 的 babel 插件会把 style 中的 `.value` 访问误判为
// 共享动画值并注入 getUseOfValueInStyleWarning 调用，导致设置页崩溃。
const seedPresets = [
  { label: '蓝', color: '#0B57D0' },
  { label: '绿', color: '#2E7D32' },
  { label: '黄', color: '#F9AB00' },
  { label: '红', color: '#C62828' },
];
const debugEnabledMessage = '调试模式已开启（仅本次运行有效）';

export default function SettingsTab() {
  const tokens = useBentoTheme();
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const seedColor = useAppStore((s) => s.seedColor);
  const setSeedColor = useAppStore((s) => s.setSeedColor);
  const debugMode = useAppStore((s) => s.debugMode);
  const toggleDebugMode = useAppStore((s) => s.toggleDebugMode);
  const [customVisible, setCustomVisible] = useState(false);
  const [customHex, setCustomHex] = useState('');
  const debugTaps = useRef({
    count: 0,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
  });
  const customValid = /^#?[0-9a-fA-F]{6}$/.test(customHex.trim());

  useEffect(
    () => () => {
      if (debugTaps.current.timer) clearTimeout(debugTaps.current.timer);
    },
    [],
  );

  function tapTitle() {
    const taps = debugTaps.current;
    taps.count += 1;
    if (taps.timer) clearTimeout(taps.timer);
    if (taps.count === 7) {
      taps.count = 0;
      taps.timer = undefined;
      showToast(toggleDebugMode() ? debugEnabledMessage : '调试模式已关闭');
      return;
    }
    taps.timer = setTimeout(() => {
      taps.count = 0;
      taps.timer = undefined;
    }, 900);
  }

  return (
    <Screen noBottomInset>
      <Header title="设置" onTitlePress={tapTitle} />
      <Body>
        <BentoCard padding="lg" style={{ gap: spacing.md }}>
          <Text variant="titleMedium" style={{ fontWeight: '700' }}>
            外观主题
          </Text>
          <SegmentedControl
            accessibilityLabel="外观主题"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'system', label: '跟随系统' },
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
            ]}
          />
          <View style={{ gap: spacing.sm }}>
            <Text variant="labelLarge">主题种子色</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {seedPresets.map((preset) => {
                const selected = seedColor.toUpperCase() === preset.color;
                return (
                  <Pressable
                    key={preset.color}
                    accessibilityRole="button"
                    accessibilityLabel={`主题色${preset.label}`}
                    onPress={() => setSeedColor(preset.color)}
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: preset.color,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderWidth: 2,
                      borderColor: selected ? tokens.text : 'transparent',
                    }}
                  >
                    {selected && <MaterialCommunityIcons name="check" size={18} color="#FFFFFF" />}
                  </Pressable>
                );
              })}
              <Button
                compact
                mode="outlined"
                onPress={() => {
                  setCustomHex(seedColor);
                  setCustomVisible(true);
                }}
              >
                自定义
              </Button>
            </View>
          </View>
          {debugMode ? (
            <StatusBanner icon="bug-outline" tone="warn" text={debugEnabledMessage} />
          ) : null}
        </BentoCard>

        <ScoreDisplaySettings />

        <NavigationCard
          title="关于魔镜"
          subtitle={`版本 ${Constants.expoConfig?.version ?? '未知'}`}
          icon="information-outline"
          onPress={() => router.navigate('/about')}
        />
      </Body>

      <Portal>
        <Dialog visible={customVisible} onDismiss={() => setCustomVisible(false)}>
          <Dialog.Title>自定义主题色</Dialog.Title>
          <Dialog.Content>
            <Text>输入六位十六进制颜色（如 #0B57D0）。</Text>
            <TextInput
              mode="outlined"
              label="主题色"
              value={customHex}
              onChangeText={setCustomHex}
              autoCapitalize="characters"
              maxLength={7}
              error={customHex.trim() !== '' && !customValid}
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setCustomVisible(false)}>取消</Button>
            <Button
              disabled={!customValid}
              onPress={() => {
                const value = customHex.trim().toUpperCase();
                setSeedColor(value.startsWith('#') ? value : `#${value}`);
                setCustomVisible(false);
              }}
            >
              确定
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}
