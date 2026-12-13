import Constants from 'expo-constants';
import { Alert, Image, Linking, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { BentoCard, useBentoTheme } from '@/src/bento';
import { NavigationCard } from '@/src/navigation-card';
import { radius, spacing, tabularNumStyle } from '@/src/theme';
import { Badge, Body, Header, Screen } from '@/src/ui';
import { useUpdates } from '@/src/update-provider';

const projectUrl = 'https://github.com/Xuuyuan/MagicMirror';
const licenseUrl = 'https://github.com/Xuuyuan/MagicMirror?tab=Apache-2.0-1-ov-file';

export default function About() {
  const tokens = useBentoTheme();
  const { checking, checkForUpdates } = useUpdates();
  const version = Constants.expoConfig?.version ?? '未知';

  async function openLink(url: string) {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('无法打开链接', '请稍后重试，或在浏览器中打开项目 GitHub 地址。');
    }
  }

  return (
    <Screen>
      <Header title="关于" back />
      <Body>
        <BentoCard padding="lg" style={{ gap: spacing.md }}>
          <View style={{ alignItems: 'center', gap: 10, paddingVertical: 12 }}>
            <Image
              source={require('../assets/icon.png')}
              accessibilityLabel="魔镜 App logo"
              resizeMode="contain"
              style={{ width: 88, height: 88, borderRadius: 22 }}
            />
            <Text variant="titleLarge" style={{ fontWeight: '700', textAlign: 'center' }}>
              魔镜
            </Text>
            <Badge label={`v${version}`} tone="primary" />
          </View>
          <Text
            variant="bodyMedium"
            style={[{ textAlign: 'center', color: tokens.textMuted }, tabularNumStyle]}
          >
            本项目遵循{' '}
            <Text
              accessibilityRole="link"
              style={{ color: tokens.accent, textDecorationLine: 'underline' }}
              onPress={() => void openLink(licenseUrl)}
            >
              Apache-2.0 license
            </Text>
            {' 开源。'}
          </Text>
        </BentoCard>
        <BentoCard padding="md">
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: spacing.md,
            }}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="titleSmall" style={{ fontWeight: '700' }}>
                检查更新
              </Text>
              <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
                通过 GitHub 获取最新版本
              </Text>
            </View>
            <Button
              compact
              mode="contained-tonal"
              style={{ borderRadius: radius.md }}
              loading={checking}
              disabled={checking}
              onPress={() => void checkForUpdates()}
            >
              立即检查
            </Button>
          </View>
        </BentoCard>
        <NavigationCard
          title="GitHub"
          subtitle="Xuuyuan/MagicMirror"
          icon="github"
          external
          onPress={() => void openLink(projectUrl)}
        />
      </Body>
    </Screen>
  );
}
