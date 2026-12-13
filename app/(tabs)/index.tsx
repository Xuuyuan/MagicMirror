import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import {
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { router } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { Appbar, Button, Menu, Text } from 'react-native-paper';
import { AcademicYearPicker } from '@/src/academic-year-picker';
import { useAccounts } from '@/src/accounts-context';
import {
  BentoCard,
  BottomSheet,
  EmptyState,
  SkeletonBlock,
  StatusBanner,
  useBentoTheme,
} from '@/src/bento';
import { ProviderError, type ExamSummary } from '@/src/domain/models';
import { providerRegistry } from '@/src/providers/registry';
import { withAccount } from '@/src/services/accounts';
import { supportsExamBinding } from '@/src/services/exam-binding';
import {
  examExtraIds,
  examExtrasOptions,
  examListOptions,
  refreshChangedExamList,
} from '@/src/services/exam-list';
import { mergeExamPages } from '@/src/services/exams';
import {
  academicYearsQueryOptions,
  profilesQueryOptions,
  unclaimedExamsQueryOptions,
} from '@/src/services/queries';
import { selectedStudentIndex, studentSwitcherVisible } from '@/src/services/students';
import { useAppStore } from '@/src/state/app';
import { radius, spacing, tabularNumStyle } from '@/src/theme';
import { Badge, Body, Card, ErrorCard, Header, LoadingState, Screen, showToast } from '@/src/ui';

export function ExamMeta({ exam, loading }: { exam: ExamSummary; loading: boolean }) {
  const parts: { key: string; node: React.ReactNode }[] = [];
  if (exam.date)
    parts.push({
      key: 'date',
      node: (
        <Text key="date" variant="bodySmall" style={[tabularNumStyle, { opacity: 0.72 }]}>
          {exam.date}
        </Text>
      ),
    });
  if (exam.category)
    parts.push({ key: 'category', node: <Badge key="category" label={exam.category} /> });
  if (exam.isUnion !== undefined)
    parts.push({
      key: 'scope',
      node: (
        <Badge
          key="scope"
          label={exam.isUnion ? '联考' : '校考'}
          tone={exam.isUnion ? 'primary' : 'default'}
        />
      ),
    });
  if (exam.subjectCount !== undefined)
    parts.push({ key: 'count', node: <Badge key="count" label={`${exam.subjectCount} 科`} /> });
  if (exam.availability === 'unavailable')
    parts.push({
      key: 'status',
      node: (
        <Text key="status" variant="bodySmall" style={{ opacity: 0.6 }}>
          未开放
        </Text>
      ),
    });
  else if (exam.hasResult === false)
    parts.push({
      key: 'load',
      node: <Badge key="load" label={loading ? '正在加载…' : '需要加载'} tone="warn" />,
    });
  if (!parts.length) return undefined;
  return (
    <View
      style={{
        marginTop: 6,
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
      }}
    >
      {parts.map((part) => part.node)}
    </View>
  );
}

/** 快捷切换账号与绑定学生的 BottomSheet，兼顾多账号与家长多孩场景。 */
function AccountQuickSwitcherSheet({
  visible,
  onDismiss,
}: {
  visible: boolean;
  onDismiss: () => void;
}) {
  const tokens = useBentoTheme();
  const { accounts, active, switchAccount, selectProfile } = useAccounts();
  const { height } = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  const provider = active && providerRegistry.get(active.providerId);
  const supportsProfiles = !!(provider?.getProfiles && provider?.selectProfile);
  const profiles = useQuery({
    ...profilesQueryOptions(active?.id ?? '', active?.revision),
    enabled: visible && !!active && supportsProfiles,
  });
  const selectedId = active?.selectedProfile?.id;
  const needsSync =
    !!selectedId && profiles.data?.length === 1 && profiles.data[0].id !== selectedId;
  const showStudentSection =
    !!active &&
    supportsProfiles &&
    (needsSync || studentSwitcherVisible(profiles.data, profiles.isPending));
  const selected = profiles.data?.[selectedStudentIndex(profiles.data, selectedId)];
  const studentSection = showStudentSection ? (
    <View
      style={{
        gap: spacing.sm,
        paddingTop: spacing.sm,
        borderTopWidth: 1,
        borderTopColor: tokens.cardBorder,
      }}
    >
      <Text variant="labelMedium" style={{ color: tokens.textMuted }}>
        当前账号绑定学生
      </Text>
      {profiles.isPending ? (
        <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
          正在读取学生…
        </Text>
      ) : profiles.error ? (
        <Button compact onPress={() => void profiles.refetch()}>
          读取失败，点击重试
        </Button>
      ) : profiles.data?.length === 0 ? (
        <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
          暂无绑定学生
        </Text>
      ) : (
        <ScrollView
          style={{ flexGrow: 0, maxHeight: Math.min(160, height / 4) }}
          contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}
          keyboardShouldPersistTaps="handled"
        >
          {profiles.data?.map((profile) => {
            const isSelected = profile.id === selected?.id;
            const locked = busy || (isSelected && (!selectedId || profile.id === selectedId));
            return (
              <Pressable
                key={profile.id}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected, disabled: locked }}
                disabled={locked}
                onPress={() => {
                  if (!active) return;
                  setBusy(true);
                  void selectProfile(active.id, profile.id)
                    .then(() => {
                      onDismiss();
                    })
                    .catch(() => {
                      showToast('切换学生失败，请重试');
                    })
                    .finally(() => {
                      setBusy(false);
                    });
                }}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: radius.pill,
                  backgroundColor: isSelected ? tokens.accent : tokens.subtleSurface,
                }}
              >
                <Text
                  variant="labelMedium"
                  style={{
                    color: isSelected ? tokens.onAccent : tokens.text,
                    fontWeight: isSelected ? '700' : '500',
                  }}
                >
                  {profile.displayName}
                  {profile.schoolName ? ` · ${profile.schoolName}` : ''}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  ) : null;

  return (
    <BottomSheet
      visible={visible}
      title="切换账号与学生"
      onDismiss={onDismiss}
      footer={
        <View style={{ gap: spacing.md }}>
          {studentSection}
          <Button
            mode="outlined"
            icon="account-cog-outline"
            style={{ borderRadius: radius.md }}
            onPress={() => {
              onDismiss();
              router.navigate('/accounts');
            }}
          >
            管理全部账号
          </Button>
        </View>
      }
    >
      <View style={{ gap: spacing.sm }}>
        {accounts.map((account) => {
          const isCurrent = active?.id === account.id;
          const name = providerRegistry.catalog.get(account.providerId)?.name ?? '平台不可用';
          return (
            <BentoCard
              key={account.id}
              active={isCurrent}
              padding="sm"
              disabled={busy || isCurrent}
              accessibilityLabel={`切换到${account.label}`}
              onPress={() => {
                setBusy(true);
                void switchAccount(account.id)
                  .then(() => {
                    onDismiss();
                  })
                  .catch(() => {
                    showToast('切换账号失败，请重试');
                  })
                  .finally(() => {
                    setBusy(false);
                  });
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.sm,
                backgroundColor: isCurrent ? tokens.accentContainer : tokens.subtleSurface,
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  variant="titleSmall"
                  numberOfLines={1}
                  style={{
                    fontWeight: '700',
                    color: isCurrent ? tokens.onAccentContainer : tokens.text,
                  }}
                >
                  {account.label}
                </Text>
                <Text
                  variant="bodySmall"
                  numberOfLines={1}
                  style={{ color: isCurrent ? tokens.onAccentContainer : tokens.textMuted }}
                >
                  {name} · {account.login}
                </Text>
              </View>
              {isCurrent ? (
                <MaterialCommunityIcons name="check" size={18} color={tokens.onAccentContainer} />
              ) : null}
            </BentoCard>
          );
        })}
        {!accounts.length ? (
          <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
            暂无账号
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** 调试模式下官方页面入口：档案页复用当前会话；登录页用于对照实验。 */
function OfficialH5Menu({ accountId }: { accountId: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <Menu
      visible={visible}
      onDismiss={() => setVisible(false)}
      statusBarHeight={0}
      anchorPosition="bottom"
      anchor={
        <Appbar.Action
          icon="web"
          accessibilityLabel="官方页面入口"
          onPress={() => setVisible(true)}
        />
      }
    >
      <Menu.Item
        title="官方考试档案（当前会话）"
        onPress={() => {
          setVisible(false);
          router.push({ pathname: '/haofenshu-webview', params: { accountId } });
        }}
      />
      <Menu.Item
        title="官方网页登录（H5 自建会话）"
        onPress={() => {
          setVisible(false);
          router.push({ pathname: '/haofenshu-webview', params: { accountId, mode: 'login' } });
        }}
      />
    </Menu>
  );
}

function ExamListSkeleton() {
  return (
    <View style={{ gap: spacing.md }}>
      {[0, 1, 2].map((index) => (
        <BentoCard key={index} padding="lg" style={{ gap: 10 }}>
          <SkeletonBlock width="42%" height={14} />
          <SkeletonBlock width="84%" height={18} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <SkeletonBlock width={54} height={20} borderRadius={radius.pill} />
            <SkeletonBlock width={48} height={20} borderRadius={radius.pill} />
          </View>
        </BentoCard>
      ))}
    </View>
  );
}

const ExamCard = memo(function ExamCard({
  item,
  isUnion,
  claiming,
  loadingThis,
  failed,
  openExam,
  loadExam,
}: {
  item: ExamSummary;
  isUnion?: boolean;
  claiming: boolean;
  loadingThis: boolean;
  failed: boolean;
  openExam: (exam: ExamSummary) => void;
  loadExam: (id: string) => void;
}) {
  const tokens = useBentoTheme();
  const unavailable = item.availability === 'unavailable';
  const accessLabel = unavailable
    ? `${item.name}未开放`
    : item.hasResult === false
      ? `加载${item.name}`
      : `查看${item.name}`;
  return (
    <BentoCard
      padding="md"
      disabled={claiming || unavailable}
      accessibilityLabel={accessLabel}
      onPress={() => openExam(item)}
      style={{ gap: 8 }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            variant="titleSmall"
            style={{
              fontSize: 15,
              lineHeight: 22,
              fontWeight: '600',
              color: unavailable ? tokens.textMuted : tokens.text,
            }}
          >
            {item.name}
          </Text>
          {item.subtitle ? (
            <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
              {item.subtitle}
            </Text>
          ) : null}
          <ExamMeta
            exam={isUnion === undefined ? item : { ...item, isUnion }}
            loading={loadingThis}
          />
        </View>
        {!unavailable ? (
          <MaterialCommunityIcons name="chevron-right" size={20} color={tokens.textMuted} />
        ) : null}
      </View>
      {failed ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 6,
            borderTopWidth: 1,
            borderTopColor: tokens.cardBorder,
          }}
        >
          <Text variant="bodySmall" style={{ color: tokens.bad }}>
            加载失败，请稍后重试。
          </Text>
          <Button compact onPress={() => loadExam(item.id)}>
            重试加载
          </Button>
        </View>
      ) : null}
    </BentoCard>
  );
});

export default function ExamsHome() {
  const tokens = useBentoTheme();
  const { active, loading, error: storageError, reload } = useAccounts();
  const debugMode = useAppStore((state) => state.debugMode);
  const showExamStudentName = useAppStore((state) => state.showExamStudentName);
  const queryClient = useQueryClient();
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const provider = active && providerRegistry.get(active.providerId);
  const yearsSupported = !!provider?.getAcademicYears;
  const years = useQuery(
    academicYearsQueryOptions(active?.id ?? '', active?.revision, yearsSupported),
  );
  const academicYear =
    years.data?.find((year) => year.id === active?.academicYear)?.id ?? years.data?.[0]?.id;

  const examOptions = {
    ...examListOptions(active?.id ?? '', active?.revision, academicYear),
    enabled: !!active && !storageError && (!yearsSupported || (!!academicYear && !!years.data)),
  };
  const query = useInfiniteQuery(examOptions);

  const claimsSupported = !storageError && !!provider?.getUnclaimedExams;
  const searchSupported = !storageError && supportsExamBinding(provider);
  const officialH5Supported = debugMode && !storageError && !!provider?.getOfficialH5Bootstrap;

  const unclaimed = useQuery({
    ...unclaimedExamsQueryOptions(active?.id ?? '', active?.revision),
    enabled: claimsSupported,
  });
  const profiles = useQuery({
    ...profilesQueryOptions(active?.id ?? '', active?.revision),
    enabled: !!active?.revision && !storageError && showExamStudentName,
  });

  const claim = useMutation({
    mutationFn: ({
      accountId,
      revision,
      examId,
    }: {
      accountId: string;
      revision: string;
      examId: string;
    }) =>
      withAccount(
        accountId,
        async (provider, session) => {
          if (!provider.loadExam) throw new ProviderError('UNSUPPORTED', '该平台不支持加载考试');
          return provider.loadExam(session, examId);
        },
        undefined,
        revision,
      ),
    onSuccess: (_result, { accountId, revision, examId }) =>
      refreshChangedExamList(queryClient, accountId, revision, examId),
  });

  const claimForAccount =
    claim.variables?.accountId === active?.id && claim.variables?.revision === active?.revision;
  const claiming = claimForAccount && claim.isPending;
  const pages = query.data?.pages;
  const exams = useMemo(() => mergeExamPages(pages ?? []), [pages]);

  const accountId = active?.id;
  const revision = active?.revision;
  const showExtras = !storageError && !!provider?.getExamExtras;
  const [visiblePages, setVisiblePages] = useState<number[]>([0]);
  const pageByExam = useMemo(() => {
    const indices = new Map<string, number>();
    if (showExtras) pages?.forEach((page, i) => page.forEach((exam) => indices.set(exam.id, i)));
    return indices;
  }, [showExtras, pages]);
  const extraQueries = useMemo(() => {
    if (!showExtras || !accountId || !revision || !pages) return [];
    return pages.flatMap((page, index) => {
      if (pages.length > 1 && !visiblePages.includes(index)) return [];
      const ids = examExtraIds(page).filter((id) => pageByExam.get(id) === index);
      return ids.length ? [examExtrasOptions(accountId, revision, ids)] : [];
    });
  }, [showExtras, accountId, revision, pages, visiblePages, pageByExam]);
  const extras = useQueries({ queries: extraQueries });
  const extraFailure = extras.find((result) => result.error);
  const unionById = new Map<string, boolean>();
  for (const result of extras) {
    if (result.error) continue;
    for (const item of result.data ?? [])
      if (item.isUnion !== undefined) unionById.set(item.id, item.isUnion);
  }
  const { mutate } = claim;
  const loadExam = useCallback(
    (examId: string) => {
      if (accountId && revision && !claiming) mutate({ accountId, revision, examId });
    },
    [accountId, revision, claiming, mutate],
  );
  const refreshExams = () => {
    if (!query.isEnabled || query.isFetching) return;
    // Keep the old pages until success, then restart pagination from the fresh cursor.
    void queryClient.prefetchInfiniteQuery({ ...examOptions, staleTime: 0, pages: 1 });
  };
  const openExam = useCallback(
    (exam: ExamSummary) => {
      if (!accountId || exam.availability === 'unavailable') return;
      if (exam.hasResult === false) {
        loadExam(exam.id);
        return;
      }
      router.push({
        pathname: '/result',
        params: {
          accountId,
          examId: exam.id,
          examName: exam.name,
          ...(exam.subtitle ? { examSubtitle: exam.subtitle } : {}),
        },
      });
    },
    [accountId, loadExam],
  );

  const selectedStudent =
    profiles.data?.[selectedStudentIndex(profiles.data, active?.selectedProfile?.id)];
  const capsuleStudent = selectedStudent?.displayName ?? active?.selectedProfile?.displayName;

  return (
    <Screen noBottomInset>
      <Header
        title="考试"
        trailing={
          <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 8, gap: 4 }}>
            {officialH5Supported && active ? <OfficialH5Menu accountId={active.id} /> : null}
            {active ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="切换账号或学生"
                onPress={() => setSwitcherOpen(true)}
                style={({ pressed }) => [
                  {
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: radius.pill,
                    backgroundColor: tokens.card,
                    borderWidth: 1,
                    borderColor: tokens.cardBorder,
                    maxWidth: 200,
                  },
                  pressed ? { opacity: 0.78 } : null,
                ]}
              >
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: tokens.accent,
                  }}
                />
                <Text
                  variant="labelMedium"
                  numberOfLines={1}
                  style={{ fontWeight: '600', flexShrink: 1 }}
                >
                  {active.label}
                  {showExamStudentName && capsuleStudent ? ` · ${capsuleStudent}` : ''}
                </Text>
                <MaterialCommunityIcons name="chevron-down" size={16} color={tokens.textMuted} />
              </Pressable>
            ) : null}
          </View>
        }
      />
      {loading ? (
        <LoadingState label="正在读取本地账号…" />
      ) : storageError ? (
        <Body>
          <Card>
            <Text>{storageError}</Text>
            <Button onPress={() => void reload()}>重试</Button>
          </Card>
        </Body>
      ) : !active ? (
        <Body>
          <EmptyState
            icon="account-plus-outline"
            title="添加第一个账号"
            description="选择阅卷平台并登录，之后启动即可查看考试。"
            actionLabel="添加账号"
            onAction={() => router.push('/account-edit')}
          />
        </Body>
      ) : (
        <FlatList
          data={exams}
          onViewableItemsChanged={({ viewableItems }) => {
            if (!pageByExam.size || !viewableItems.length) return;
            const next = [
              ...new Set(viewableItems.map(({ item }) => pageByExam.get(item.id) ?? 0)),
            ];
            if (
              next.length !== visiblePages.length ||
              next.some((page, i) => page !== visiblePages[i])
            )
              setVisiblePages(next);
          }}
          keyExtractor={(exam) => exam.id}
          contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1, paddingBottom: 24 }}
          refreshing={query.isRefetching}
          onRefresh={() => {
            refreshExams();
            if (claimsSupported) void unclaimed.refetch({ cancelRefetch: false });
          }}
          ListHeaderComponent={
            <View style={{ gap: 12 }}>
              {unclaimed.data?.length ? (
                <StatusBanner
                  icon="bell-outline"
                  tone="tertiary"
                  text={`有 ${unclaimed.data.length} 场待认领考试，点击核对考号`}
                  onPress={() =>
                    router.push({ pathname: '/claims' as never, params: { accountId: active.id } })
                  }
                />
              ) : null}
              {yearsSupported || searchSupported ? (
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  {yearsSupported ? (
                    <AcademicYearPicker
                      key={`${active.id}:${active.revision}`}
                      accountId={active.id}
                      revision={active.revision}
                      years={years.data ?? []}
                      selected={academicYear}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                  {searchSupported ? (
                    <Button
                      mode="outlined"
                      icon="magnify"
                      style={[{ borderRadius: radius.md }, !yearsSupported ? { flex: 1 } : null]}
                      onPress={() =>
                        router.push({
                          pathname: '/exam-search' as never,
                          params: { accountId: active.id, revision: active.revision },
                        })
                      }
                    >
                      搜索考试项目
                    </Button>
                  ) : null}
                </View>
              ) : null}
              {yearsSupported && years.error ? (
                <ErrorCard
                  error={years.error}
                  retry={() => void years.refetch()}
                  accountId={active.id}
                />
              ) : null}
              {yearsSupported && years.data?.length === 0 ? (
                <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
                  平台暂无可选学年
                </Text>
              ) : null}
              {query.error ? (
                <ErrorCard error={query.error} retry={refreshExams} accountId={active.id} />
              ) : extraFailure ? (
                <ErrorCard
                  error={extraFailure.error}
                  retry={() => void extraFailure.refetch()}
                  accountId={active.id}
                />
              ) : null}
            </View>
          }
          ListEmptyComponent={
            yearsSupported && years.isError ? null : yearsSupported &&
              years.data?.length === 0 ? null : query.isPending ? (
              <ExamListSkeleton />
            ) : !query.error ? (
              <EmptyState icon="file-document-outline" title="暂无考试" />
            ) : null
          }
          renderItem={({ item }) => (
            <ExamCard
              item={item}
              isUnion={item.hasResult ? unionById.get(item.id) : undefined}
              claiming={claiming}
              loadingThis={claiming && claim.variables?.examId === item.id}
              failed={claimForAccount && !!claim.error && claim.variables?.examId === item.id}
              openExam={openExam}
              loadExam={loadExam}
            />
          )}
          ListFooterComponent={
            query.hasNextPage ? (
              <Button
                mode="outlined"
                style={{ borderRadius: radius.md }}
                loading={query.isFetchingNextPage}
                disabled={!query.isEnabled || query.isFetching}
                onPress={() => void query.fetchNextPage({ cancelRefetch: false })}
              >
                加载更多
              </Button>
            ) : null
          }
        />
      )}
      <AccountQuickSwitcherSheet visible={switcherOpen} onDismiss={() => setSwitcherOpen(false)} />
    </Screen>
  );
}
