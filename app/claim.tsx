import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { Image, View } from 'react-native';
import { Button, RadioButton, Text } from 'react-native-paper';
import { useAccounts } from '@/src/accounts-context';
import { withAccount } from '@/src/services/accounts';
import { refreshChangedExamList } from '@/src/services/exam-list';
import { accountQueryKeys } from '@/src/services/queries';
import { radius } from '@/src/theme';
import { Screen, Header, Body, Card, ErrorCard, LoadingState, backOrHome } from '@/src/ui';

interface ClaimSelection {
  accountId: string;
  revision: string;
  examId: string;
  studentCode: string;
}

export default function Claim() {
  const { accountId, examId, examName, studentCodes } = useLocalSearchParams<{
    accountId: string;
    examId: string;
    examName: string;
    studentCodes: string;
  }>();
  const { accounts } = useAccounts();
  const account = accounts.find((item) => item.id === accountId);
  const revision = account?.revision;
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  let codes: string[] = [];
  try {
    const parsed: unknown = JSON.parse(studentCodes ?? '[]');
    if (Array.isArray(parsed))
      codes = parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    codes = [];
  }
  const query = useQuery({
    queryKey: ['account', accountId, revision, 'claim-candidates', examId, codes],
    enabled: !!accountId && !!revision && !!examId && codes.length > 0,
    queryFn: ({ signal }) =>
      withAccount(
        accountId!,
        (provider, session, requestSignal) =>
          provider.getClaimCandidates
            ? provider.getClaimCandidates(session, examId!, codes, { signal: requestSignal })
            : Promise.resolve([]),
        signal,
        revision,
      ),
  });
  const claim = useMutation({
    mutationFn: ({ accountId, revision, examId, studentCode }: ClaimSelection) =>
      withAccount(
        accountId,
        (provider, session, requestSignal) =>
          provider.claimExam
            ? provider.claimExam(session, examId, studentCode, { signal: requestSignal })
            : Promise.reject(new Error('该平台不支持考试认领')),
        undefined,
        revision,
      ),
    onSuccess: (_result, { accountId, revision, examId }) =>
      Promise.all([
        refreshChangedExamList(queryClient, accountId, revision),
        queryClient.invalidateQueries({
          queryKey: accountQueryKeys.unclaimedExams(accountId, revision),
          exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: accountQueryKeys.result(accountId, revision, examId),
          exact: true,
        }),
      ]),
  });
  const [selection, setSelection] = useState<ClaimSelection>();
  const selected =
    selection &&
    selection.accountId === accountId &&
    selection.revision === revision &&
    selection.examId === examId &&
    query.data?.some((candidate) => candidate.studentCode === selection.studentCode)
      ? selection
      : undefined;
  if (query.isLoading)
    return (
      <Screen>
        <Header title="认领考试" back />
        <LoadingState label="正在读取候选答题卡…" />
      </Screen>
    );
  if (query.error)
    return (
      <Screen>
        <Header title="认领考试" back />
        <Body>
          <ErrorCard error={query.error} retry={() => void query.refetch()} accountId={accountId} />
        </Body>
      </Screen>
    );
  function confirm() {
    if (!selected || claim.isPending) return;
    claim.mutate(selected, {
      onSuccess: () => {
        if (navigation.isFocused()) backOrHome();
      },
    });
  }
  return (
    <Screen>
      <Header title="认领考试" back />
      <Body>
        <Card>
          <Text variant="titleMedium" style={{ fontWeight: '700' }}>
            {examName}
          </Text>
          {query.data?.length ? (
            <Text variant="bodySmall" style={{ opacity: 0.72 }}>
              请选择属于本人的考号，再确认认领。
            </Text>
          ) : null}
          {query.data?.length ? (
            query.data.map((candidate) => (
              <View key={candidate.studentCode} style={{ gap: 8 }}>
                <RadioButton.Item
                  label={`考号：${candidate.studentCode}`}
                  value={candidate.studentCode}
                  status={selected?.studentCode === candidate.studentCode ? 'checked' : 'unchecked'}
                  onPress={() => {
                    if (accountId && revision && examId)
                      setSelection({
                        accountId,
                        revision,
                        examId,
                        studentCode: candidate.studentCode,
                      });
                  }}
                />
                {candidate.url ? (
                  <Image
                    source={{ uri: candidate.url }}
                    resizeMode="contain"
                    style={{ width: '100%', height: 260 }}
                  />
                ) : null}
              </View>
            ))
          ) : (
            <Text>
              {account && examId ? '平台没有返回可核对的候选答题卡。' : '账号或考试已不可用。'}
            </Text>
          )}
          <Button
            mode="contained"
            style={{ borderRadius: radius.md }}
            disabled={!selected || claim.isPending}
            loading={claim.isPending}
            onPress={confirm}
          >
            确认认领
          </Button>
          {claim.error ? <Text>认领失败，请确认考号后重试。</Text> : null}
        </Card>
      </Body>
    </Screen>
  );
}
