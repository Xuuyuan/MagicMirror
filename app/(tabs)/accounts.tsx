import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Button, Dialog, Portal, Text, useTheme } from 'react-native-paper';
import { useAccounts, type AccountSummary } from '@/src/accounts-context';
import { BentoCard, EmptyState, useBentoTheme } from '@/src/bento';
import { providerRegistry } from '@/src/providers/registry';
import { radius, spacing } from '@/src/theme';
import { Badge, Body, Header, Screen, showToast } from '@/src/ui';

export default function AccountsTab() {
  const tokens = useBentoTheme();
  const { fonts } = useTheme();
  const { accounts, active, switchAccount, removeAccount } = useAccounts();
  const [removing, setRemoving] = useState<AccountSummary>();
  const [removeError, setRemoveError] = useState('');
  const [busy, setBusy] = useState(false);

  async function select(id: string) {
    setBusy(true);
    try {
      await switchAccount(id);
      showToast('已切换账号');
    } catch {
      showToast('切换账号失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    setRemoveError('');
    try {
      await removeAccount(removing.id);
      setRemoving(undefined);
    } catch {
      setRemoveError('账号删除未完成，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen noBottomInset>
      <Header
        title="账号"
        trailing={
          <Button
            mode="contained"
            compact
            icon="plus"
            disabled={busy}
            style={{ marginRight: 12, borderRadius: radius.pill }}
            onPress={() => router.push('/account-edit')}
          >
            添加账号
          </Button>
        }
      />
      <Body>
        {accounts.map((account) => {
          const isCurrent = active?.id === account.id;
          const providerName =
            providerRegistry.get(account.providerId)?.metadata.name ?? '平台不可用';
          return (
            <BentoCard
              key={account.id}
              active={isCurrent}
              accentBarColor={isCurrent ? tokens.accent : tokens.cardBorder}
              padding="md"
              disabled={busy || isCurrent}
              accessibilityLabel={`切换到${account.label}`}
              onPress={() => void select(account.id)}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: spacing.sm,
                }}
              >
                <Text
                  variant="titleMedium"
                  numberOfLines={1}
                  style={{ fontWeight: '700', flex: 1, color: tokens.text }}
                >
                  {account.label}
                </Text>
                {isCurrent ? (
                  <Badge label="当前使用" tone="primary" />
                ) : (
                  <Button
                    compact
                    mode="text"
                    disabled={busy}
                    onPress={() => void select(account.id)}
                  >
                    切换
                  </Button>
                )}
              </View>
              <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
                {providerName} · {account.login}
              </Text>
              {account.selectedProfile ? (
                <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
                  当前学生：{account.selectedProfile.displayName}
                  {account.selectedProfile.schoolName
                    ? ` · ${account.selectedProfile.schoolName}`
                    : ''}
                </Text>
              ) : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm, paddingTop: 4 }}>
                <Button
                  compact
                  mode="outlined"
                  style={{ flex: 1, borderRadius: radius.md }}
                  contentStyle={{ minHeight: 32 }}
                  labelStyle={{ marginVertical: 4 }}
                  disabled={busy}
                  onPress={() =>
                    router.push({ pathname: '/account-edit', params: { id: account.id } })
                  }
                >
                  编辑
                </Button>
                <Button
                  compact
                  mode="outlined"
                  textColor={tokens.bad}
                  style={{ flex: 1, borderRadius: radius.md }}
                  contentStyle={{ minHeight: 32 }}
                  labelStyle={{ marginVertical: 4 }}
                  disabled={busy}
                  onPress={() => {
                    setRemoveError('');
                    setRemoving(account);
                  }}
                >
                  删除
                </Button>
              </View>
            </BentoCard>
          );
        })}
        {!accounts.length ? (
          <EmptyState
            icon="account-off-outline"
            title="暂无账号"
            description="添加阅卷平台账号后即可查看考试与成绩。"
            actionLabel="添加账号"
            onAction={() => router.push('/account-edit')}
          />
        ) : null}
      </Body>
      <Portal>
        <Dialog visible={!!removing} onDismiss={() => !busy && setRemoving(undefined)}>
          <Dialog.Title style={fonts.titleLarge}>确认删除账号吗？</Dialog.Title>
          <Dialog.Content>
            <Text>本操作将删除账号 {removing?.label} 的配置、登录凭据和缓存。</Text>
            {removeError ? (
              <Text accessibilityRole="alert" style={{ color: tokens.bad, marginTop: 8 }}>
                {removeError}
              </Text>
            ) : null}
          </Dialog.Content>
          <Dialog.Actions>
            <Button disabled={busy} onPress={() => setRemoving(undefined)}>
              取消
            </Button>
            <Button
              loading={busy}
              disabled={busy}
              textColor={tokens.bad}
              onPress={() => void remove()}
            >
              确认删除
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </Screen>
  );
}
