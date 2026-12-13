import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { BentoCard, useBentoTheme } from './bento';
import { radius, spacing } from './theme';

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export function NavigationCard({
  title,
  subtitle,
  icon,
  external = false,
  onPress,
}: {
  title: string;
  subtitle?: string;
  icon: IconName;
  external?: boolean;
  onPress: () => void;
}) {
  const tokens = useBentoTheme();
  return (
    <BentoCard
      accessibilityLabel={title}
      onPress={onPress}
      padding="md"
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
    >
      <View
        style={{
          width: 38,
          height: 38,
          borderRadius: radius.sm,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: tokens.subtleSurface,
        }}
      >
        <MaterialCommunityIcons name={icon} size={20} color={tokens.accent} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text variant="titleSmall" style={{ fontWeight: '600', color: tokens.text }}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="bodySmall" style={{ color: tokens.textMuted }} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <MaterialCommunityIcons
        name={external ? 'open-in-new' : 'chevron-right'}
        size={20}
        color={tokens.textMuted}
      />
    </BentoCard>
  );
}
