import { useCallback, useState, type ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';
import { BackHandler, View, type StyleProp, type ViewStyle } from 'react-native';
import { Button, Menu, useTheme } from 'react-native-paper';
import { radius } from './theme';

const batchSize = 30;

// 菜单关闭时卸载，下一次展开从首批选项开始。
function OptionBatch<T>({
  options,
  children,
  disabled,
}: {
  options: readonly T[];
  children: (option: T) => ReactNode;
  disabled?: boolean;
}) {
  const [limit, setLimit] = useState(batchSize);
  return (
    <>
      {options.slice(0, limit).map(children)}
      {limit < options.length && (
        <Button disabled={disabled} onPress={() => setLimit((count) => count + batchSize)}>
          加载更多选项
        </Button>
      )}
    </>
  );
}

export function InlineSelect<T extends string | boolean>({
  label,
  accessibilityLabel,
  options,
  value,
  open,
  onOpenChange,
  onSelect,
  disabled,
  loading,
  style,
}: {
  label: string;
  accessibilityLabel?: string;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value?: T;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (value: T) => void;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();

  useFocusEffect(
    useCallback(() => {
      if (!open) return;
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        onOpenChange(false);
        return true;
      });
      return () => back.remove();
    }, [open, onOpenChange]),
  );

  return (
    <View
      style={[
        {
          borderWidth: 1,
          borderColor: disabled ? colors.surfaceDisabled : colors.outline,
          borderRadius: radius.md,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <Button
        mode="text"
        icon={open ? 'chevron-up' : 'chevron-down'}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: open }}
        disabled={disabled}
        loading={loading}
        onPress={() => onOpenChange(!open)}
        style={{ borderRadius: 0 }}
        contentStyle={{ flexDirection: 'row-reverse', justifyContent: 'space-between' }}
        labelStyle={{ flex: 1, textAlign: 'left' }}
      >
        {label}
      </Button>
      {open && (
        <View
          accessibilityRole="menu"
          style={{ borderTopWidth: 1, borderTopColor: colors.outlineVariant }}
        >
          <OptionBatch options={options} disabled={disabled}>
            {(option) => {
              const selected = option.value === value;
              return (
                <Menu.Item
                  key={String(option.value)}
                  trailingIcon={selected ? 'check' : undefined}
                  title={option.label}
                  accessibilityState={{ selected }}
                  disabled={disabled || option.disabled}
                  style={{ maxWidth: '100%' }}
                  contentStyle={{ minWidth: 0, maxWidth: '100%' }}
                  onPress={() => {
                    onOpenChange(false);
                    onSelect(option.value);
                  }}
                />
              );
            }}
          </OptionBatch>
        </View>
      )}
    </View>
  );
}
