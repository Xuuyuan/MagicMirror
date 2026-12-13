import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Button, IconButton, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { bentoTokens, radius, spacing, tabularNumStyle, type BentoTokens } from '@/src/theme';

/** 读取当前 Paper 主题并返回 Bento 设计令牌。 */
export function useBentoTheme(): BentoTokens {
  return bentoTokens(useTheme());
}

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

const cardPadding: Record<'none' | 'sm' | 'md' | 'lg', number> = {
  none: 0,
  sm: 10,
  md: 14,
  lg: 16,
};

/** 极简 Bento 卡片容器：纯净底色、1px 细描边、可选左侧色标竖条与整卡点击反馈。 */
export function BentoCard({
  children,
  accentBarColor,
  active = false,
  padding = 'md',
  onPress,
  disabled = false,
  accessibilityLabel,
  style,
}: {
  children: ReactNode;
  accentBarColor?: string;
  active?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  onPress?: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const tokens = useBentoTheme();
  const pad = cardPadding[padding];
  const containerStyle: StyleProp<ViewStyle> = [
    {
      backgroundColor: tokens.card,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: active ? tokens.accent : tokens.cardBorder,
      padding: pad,
    },
    style,
  ];
  const inner = accentBarColor ? (
    <View style={{ flexDirection: 'row', gap: spacing.md }}>
      <View
        style={{
          width: 4,
          borderRadius: radius.pill,
          backgroundColor: accentBarColor,
        }}
      />
      <View style={{ flex: 1, minWidth: 0, gap: spacing.sm }}>{children}</View>
    </View>
  ) : (
    children
  );
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [containerStyle, pressed && !disabled ? { opacity: 0.78 } : null]}
      >
        {inner}
      </Pressable>
    );
  }
  return <View style={containerStyle}>{inner}</View>;
}

/** 统计与排名小卡：统一使用等宽数字（tabular-nums）与柔和表面层级。 */
export function MetricTile({
  label,
  value,
  suffix,
  subtext,
  accent = false,
  style,
}: {
  label: string;
  value: string | number;
  suffix?: string;
  subtext?: string;
  accent?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const tokens = useBentoTheme();
  return (
    <View
      style={[
        {
          backgroundColor: accent ? tokens.accentContainer : tokens.subtleSurface,
          borderRadius: radius.md,
          paddingHorizontal: 10,
          paddingVertical: 8,
          gap: 2,
          minWidth: 88,
        },
        style,
      ]}
    >
      <Text
        variant="labelSmall"
        numberOfLines={1}
        style={{ color: accent ? tokens.onAccentContainer : tokens.textMuted }}
      >
        {label}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 2 }}>
        <Text
          variant="titleMedium"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            tabularNumStyle,
            {
              fontWeight: '700',
              color: accent ? tokens.onAccentContainer : tokens.text,
              flexShrink: 1,
            },
          ]}
        >
          {value}
        </Text>
        {suffix !== undefined && suffix !== '' ? (
          <Text
            variant="bodySmall"
            numberOfLines={1}
            style={[
              tabularNumStyle,
              { color: accent ? tokens.onAccentContainer : tokens.textMuted },
            ]}
          >
            {suffix}
          </Text>
        ) : null}
      </View>
      {subtext ? (
        <Text
          variant="labelSmall"
          numberOfLines={1}
          style={[tabularNumStyle, { color: accent ? tokens.onAccentContainer : tokens.accent }]}
        >
          {subtext}
        </Text>
      ) : null}
    </View>
  );
}

/** 基于 SVG 的环形得分率进度环；progress 自动钳制到 [0, 1]。 */
export function ScoreRing({
  progress,
  size = 60,
  strokeWidth = 5,
  color,
  trackColor,
  accessibilityLabel,
}: {
  progress: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  trackColor?: string;
  accessibilityLabel?: string;
}) {
  const tokens = useBentoTheme();
  const clamped = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  const center = size / 2;
  const ringRadius = Math.max(1, (size - strokeWidth) / 2);
  const circumference = 2 * Math.PI * ringRadius;
  const dashOffset = circumference * (1 - clamped);
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel ?? `得分率 ${Math.round(clamped * 100)}%`}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <Circle
          cx={center}
          cy={center}
          r={ringRadius}
          fill="none"
          stroke={trackColor ?? tokens.surfaceHigh}
          strokeWidth={strokeWidth}
        />
        <Circle
          cx={center}
          cy={center}
          r={ringRadius}
          fill="none"
          stroke={color ?? tokens.accent}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${circumference}`}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </Svg>
    </View>
  );
}

/** 整行标题区可点击展开/收起的 Bento 卡片，支持受控或非受控模式。 */
export function CollapsibleCard({
  title,
  subtitle,
  expanded: controlledExpanded,
  defaultExpanded = false,
  onToggle,
  trailing,
  children,
  style,
}: {
  title: string;
  subtitle?: string;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onToggle?: (next: boolean) => void;
  trailing?: ReactNode;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const tokens = useBentoTheme();
  const [uncontrolled, setUncontrolled] = useState(defaultExpanded);
  const isExpanded = controlledExpanded ?? uncontrolled;
  function handleToggle() {
    const next = !isExpanded;
    if (controlledExpanded === undefined) setUncontrolled(next);
    onToggle?.(next);
  }
  return (
    <BentoCard style={[{ gap: isExpanded ? spacing.md : 0 }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: isExpanded }}
        accessibilityLabel={`${isExpanded ? '收起' : '展开'}${title}`}
        onPress={handleToggle}
        style={({ pressed }) => [
          {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
          },
          pressed ? { opacity: 0.72 } : null,
        ]}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text variant="titleMedium" style={{ fontWeight: '600', color: tokens.text }}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {trailing}
        <MaterialCommunityIcons
          name={isExpanded ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={tokens.textMuted}
        />
      </Pressable>
      {isExpanded ? <View style={{ gap: spacing.sm }}>{children}</View> : null}
    </BentoCard>
  );
}

/** 极简胶囊分段控制器。 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel?: string;
}) {
  const tokens = useBentoTheme();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={{
        flexDirection: 'row',
        padding: 4,
        borderRadius: radius.md,
        backgroundColor: tokens.subtleSurface,
        gap: 4,
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{
              flex: 1,
              paddingVertical: 7,
              paddingHorizontal: 8,
              borderRadius: radius.sm,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: selected ? tokens.card : 'transparent',
            }}
          >
            <Text
              variant="labelMedium"
              numberOfLines={1}
              style={{
                fontWeight: selected ? '700' : '500',
                color: selected ? tokens.accent : tokens.textMuted,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 紧凑流式筛选芯片组。 */
export function FilterChips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const tokens = useBentoTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: selected ? 'transparent' : tokens.cardBorder,
              backgroundColor: selected ? tokens.accentContainer : tokens.card,
            }}
          >
            <Text
              variant="labelMedium"
              style={{
                fontWeight: selected ? '600' : '500',
                color: selected ? tokens.onAccentContainer : tokens.textMuted,
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 带图标的柔和状态横幅，可用于待认领提醒、平台提示等。 */
export function StatusBanner({
  text,
  icon = 'bell-outline',
  tone = 'tertiary',
  onPress,
  onDismiss,
}: {
  text: string;
  icon?: IconName;
  tone?: 'tertiary' | 'primary' | 'warn';
  onPress?: () => void;
  onDismiss?: () => void;
}) {
  const tokens = useBentoTheme();
  const palette =
    tone === 'primary'
      ? { bg: tokens.accentContainer, fg: tokens.onAccentContainer }
      : tone === 'warn'
        ? { bg: tokens.warnBg, fg: tokens.warn }
        : { bg: tokens.tertiaryContainer, fg: tokens.onTertiaryContainer };
  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.sm,
        backgroundColor: palette.bg,
        borderRadius: radius.md,
        paddingHorizontal: 12,
        paddingVertical: 10,
      }}
    >
      <MaterialCommunityIcons name={icon} size={18} color={palette.fg} />
      <Text variant="bodySmall" style={{ flex: 1, color: palette.fg, fontWeight: '500' }}>
        {text}
      </Text>
      {onPress ? (
        <MaterialCommunityIcons name="chevron-right" size={18} color={palette.fg} />
      ) : null}
      {onDismiss ? (
        <IconButton
          icon="close"
          size={16}
          iconColor={palette.fg}
          style={{ margin: 0 }}
          accessibilityLabel="关闭提示"
          onPress={onDismiss}
        />
      ) : null}
    </View>
  );
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        onPress={onPress}
        style={({ pressed }) => (pressed ? { opacity: 0.8 } : null)}
      >
        {content}
      </Pressable>
    );
  }
  return content;
}

/** 居中柔和空状态视图。 */
export function EmptyState({
  icon = 'inbox-outline',
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const tokens = useBentoTheme();
  return (
    <BentoCard padding="lg" style={{ alignItems: 'center', gap: spacing.md, paddingVertical: 28 }}>
      <View
        style={{
          width: 52,
          height: 52,
          borderRadius: 26,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: tokens.accentContainer,
        }}
      >
        <MaterialCommunityIcons name={icon} size={26} color={tokens.onAccentContainer} />
      </View>
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Text variant="titleMedium" style={{ fontWeight: '700', textAlign: 'center' }}>
          {title}
        </Text>
        {description ? (
          <Text variant="bodySmall" style={{ color: tokens.textMuted, textAlign: 'center' }}>
            {description}
          </Text>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <Button mode="contained" onPress={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </BentoCard>
  );
}

/** 轻量循环呼吸骨架占位块。 */
export function SkeletonBlock({
  width = '100%',
  height = 18,
  borderRadius = radius.sm,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const tokens = useBentoTheme();
  const [opacity] = useState(() => new Animated.Value(0.45));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.9, duration: 750, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.45, duration: 750, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return (
    <Animated.View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: tokens.surfaceHigh,
          opacity,
        },
        style,
      ]}
    />
  );
}

/** 底部弹出层，标题区可向下拖动关闭。 */
export function BottomSheet({
  visible,
  title,
  onDismiss,
  children,
  footer,
}: {
  visible: boolean;
  title?: string;
  onDismiss: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const tokens = useBentoTheme();
  const insets = useSafeAreaInsets();
  const [translateY] = useState(() => new Animated.Value(0));
  const dismissRef = useRef(onDismiss);
  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);
  useEffect(() => {
    if (!visible) {
      translateY.stopAnimation();
      translateY.setValue(0);
    }
  }, [translateY, visible]);
  const [drag, setDrag] = useState<ReturnType<typeof PanResponder.create>>();
  useEffect(() => {
    const reset = () => Animated.spring(translateY, { toValue: 0, useNativeDriver: true }).start();
    setDrag(
      PanResponder.create({
        onStartShouldSetPanResponder: ({ nativeEvent }) => nativeEvent.touches.length === 1,
        onPanResponderGrant: () => translateY.stopAnimation(),
        onPanResponderMove: (_, { dy }) => translateY.setValue(Math.max(0, dy)),
        onPanResponderRelease: (_, { dx, dy, vy }) => {
          if (dy > Math.abs(dx) && (dy >= 80 || (dy >= 24 && vy >= 0.65))) {
            dismissRef.current();
          } else {
            reset();
          }
        },
        onPanResponderTerminate: reset,
      }),
    );
  }, [translateY]);
  if (!visible) return null;
  return (
    <Modal
      transparent
      visible={visible}
      animationType="slide"
      onRequestClose={onDismiss}
      statusBarTranslucent
    >
      <View style={[styles.sheetBackdrop, { paddingTop: insets.top + 48 }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="关闭弹窗"
          onPress={onDismiss}
        />
        <Animated.View
          style={{
            maxHeight: '100%',
            backgroundColor: tokens.card,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            borderTopWidth: 1,
            borderColor: tokens.cardBorder,
            paddingHorizontal: spacing.lg,
            paddingBottom: insets.bottom + spacing.lg,
            gap: spacing.md,
            transform: [{ translateY }],
          }}
        >
          <View
            collapsable={false}
            style={{ paddingTop: spacing.md, gap: spacing.md }}
            {...drag?.panHandlers}
          >
            <View
              style={{
                width: 36,
                height: 4,
                borderRadius: radius.pill,
                backgroundColor: tokens.cardBorder,
                alignSelf: 'center',
              }}
            />
            {title ? (
              <Text variant="titleMedium" style={{ fontWeight: '700', color: tokens.text }}>
                {title}
              </Text>
            ) : null}
          </View>
          <ScrollView
            style={styles.sheetContent}
            contentContainerStyle={{ gap: spacing.md }}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {footer}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  sheetContent: {
    flexGrow: 0,
    flexShrink: 1,
  },
});
