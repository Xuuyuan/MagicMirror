import { useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Text } from 'react-native-paper';
import { useAccounts } from './accounts-context';
import { ProviderError, type AcademicYear } from './domain/models';
import { InlineSelect } from './inline-select';
import { accountStorage } from './storage/accounts';

export function AcademicYearPicker({
  accountId,
  revision,
  years,
  selected,
  style,
}: {
  accountId: string;
  revision: string;
  years: AcademicYear[];
  selected?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { reload } = useAccounts();
  const client = useQueryClient();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function choose(year: string) {
    setBusy(true);
    setError('');
    try {
      await client.cancelQueries({ queryKey: ['account', accountId, revision, 'exams'] });
      if (!(await accountStorage.setAcademicYear(accountId, revision, year)))
        throw new ProviderError('RESTRICTED', '账号已变更，请重新加载');
      await reload();
    } catch (failure) {
      setError(failure instanceof ProviderError ? failure.message : '学年保存失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={style}>
      <InlineSelect
        label={years.find((year) => year.id === selected)?.label ?? '选择学年'}
        value={selected}
        options={years.map((year) => ({
          value: year.id,
          label: year.label,
          disabled: year.id === selected,
        }))}
        disabled={busy || !years.length}
        loading={busy}
        open={visible}
        onOpenChange={setVisible}
        onSelect={(year) => void choose(year)}
      />
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}
    </View>
  );
}
