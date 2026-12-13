import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { FlatList, Pressable, View } from 'react-native';
import { Button, IconButton, List, Text } from 'react-native-paper';
import { useAccounts } from '@/src/accounts-context';
import {
  BentoCard,
  EmptyState,
  FilterChips,
  SegmentedControl,
  StatusBanner,
  useBentoTheme,
} from '@/src/bento';
import { isNetworkError } from '@/src/services/errors';
import { ChapterAnalysis } from '@/src/chapter-analysis';
import type { AnswerSheet, QuestionScore, SubjectDetail } from '@/src/domain/models';
import { EssaySection } from '@/src/essay-section';
import { GradeBadge } from '@/src/grade-badge';
import { providerRegistry } from '@/src/providers/registry';
import { QuestionImagePreview, type QuestionImageSelection } from '@/src/question-image-preview';
import { QuestionScoreGroups, type QuestionImageKind } from '@/src/question-score-groups';
import { ReportSections } from '@/src/report-sections';
import { examDisplayName } from '@/src/services/exam-display';
import {
  answerSheetsQueryOptions,
  essayQueryOptions,
  examResultQueryOptions,
  paperImagesQueryOptions,
  subjectQueryOptions,
  subjectStatisticsQueryOptions,
  watermarkedAnswerSheetsQueryOptions,
} from '@/src/services/queries';
import { flattenQuestions, isWrongQuestion } from '@/src/services/subjects';
import { SheetActionsSheet } from '@/src/sheet-actions';
import { SheetArchiveNotice } from '@/src/sheet-archive';
import { AdaptiveSheetImage, SheetViewerModal } from '@/src/sheet-image';
import {
  archivedSheetMessage,
  missingPaperImagesMessage,
  sheetImageFailureMessage,
} from '@/src/services/sheet-messages';
import { radius, spacing, tabularNumStyle } from '@/src/theme';
import { DetailHeader } from '@/src/detail-header';
import { Body, Card, ErrorCard, Header, LoadingState, Screen, useDoubleTap } from '@/src/ui';

type SubjectTab = 'overview' | 'questions' | 'sheets';
type QuestionFilter = 'all' | 'wrong' | 'objective' | 'subjective';
type SheetKind = 'answer' | 'paper';

function AnalysisCard({
  title,
  items,
}: {
  title: string;
  items?: { label: string; values: Record<string, string> }[];
}) {
  const [expanded, setExpanded] = useState(false);
  if (!items?.length) return null;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => setExpanded((value) => !value)} style={{ flex: 1 }}>
          <Text variant="titleMedium" style={{ fontWeight: '700' }}>
            {title}
          </Text>
        </Pressable>
        <IconButton
          style={{ marginVertical: 0 }}
          icon={expanded ? 'chevron-up' : 'chevron-down'}
          accessibilityLabel={`${expanded ? '收起' : '展开'}${title}`}
          onPress={() => setExpanded((value) => !value)}
        />
      </View>
      {expanded
        ? items.map((item) => (
            <List.Item
              key={item.label}
              title={item.label}
              titleNumberOfLines={0}
              description={Object.entries(item.values)
                .map(([key, value]) => `${key} ${value}`)
                .join(' · ')}
              descriptionNumberOfLines={0}
            />
          ))
        : null}
    </Card>
  );
}

function AnswerDetailsCard({
  children,
  expanded,
  toggle,
}: {
  children: ReactNode;
  expanded: boolean;
  toggle: () => void;
}) {
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={toggle} style={{ flex: 1 }}>
          <Text variant="titleMedium" style={{ fontWeight: '700' }}>
            答题详情
          </Text>
        </Pressable>
        <IconButton
          style={{ marginVertical: 0 }}
          icon={expanded ? 'chevron-up' : 'chevron-down'}
          accessibilityLabel={`${expanded ? '收起' : '展开'}答题详情`}
          onPress={toggle}
        />
      </View>
      {expanded && children}
    </Card>
  );
}

function SubjectStatistics({
  statistics,
  defeatRates,
}: {
  statistics?: SubjectDetail['statistics'];
  defeatRates?: SubjectDetail['defeatRates'];
}) {
  const tokens = useBentoTheme();
  const items =
    statistics?.filter(
      (stat) =>
        stat.scope !== '标准分' &&
        (stat.averageScore !== undefined ||
          stat.participantCount !== undefined ||
          stat.rank !== undefined),
    ) ?? [];
  const scopeName = (scope: string) =>
    scope === '总排名' ? '联考' : scope === '年级' ? '学校' : scope;
  const averages = items.filter((stat) => stat.averageScore !== undefined);
  const rankings = items.filter(
    (stat) => stat.rank !== undefined || stat.participantCount !== undefined,
  );
  if (!items.length) return null;
  return (
    <View style={{ gap: 8 }}>
      {averages.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {averages.map((stat) => (
            <View
              key={`${stat.scope}-average`}
              style={{
                flex: 1,
                minWidth: 92,
                borderRadius: radius.md,
                padding: 10,
                backgroundColor: tokens.subtleSurface,
              }}
            >
              <Text variant="labelSmall" style={{ color: tokens.textMuted }}>
                {scopeName(stat.scope)}均分
              </Text>
              <Text variant="bodyLarge" style={[tabularNumStyle, { fontWeight: '700' }]}>
                {stat.averageScore}
              </Text>
            </View>
          ))}
        </View>
      )}
      {rankings.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {rankings.map((stat) => {
            const rate = defeatRates?.find(
              (item) =>
                item.scope ===
                (stat.scope === '班级' ? 'class' : stat.scope === '年级' ? 'grade' : undefined),
            )?.value;
            return (
              <View
                key={`${stat.scope}-rank`}
                style={{
                  flex: 1,
                  minWidth: 92,
                  minHeight: 72,
                  borderRadius: radius.md,
                  padding: 10,
                  backgroundColor: tokens.subtleSurface,
                }}
              >
                <Text variant="labelSmall" style={{ color: tokens.textMuted }}>
                  {scopeName(stat.scope)}
                  {stat.rank !== undefined || stat.rankMax !== undefined ? '排名' : '人数'}
                  {stat.estimate ? '（预估）' : ''}
                </Text>
                {stat.rank !== undefined && (
                  <View
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      alignItems: 'flex-end',
                      justifyContent: 'space-between',
                      gap: 4,
                    }}
                  >
                    <Text
                      variant="headlineSmall"
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[tabularNumStyle, { fontWeight: '700', flexShrink: 1 }]}
                    >
                      {stat.rankMax !== undefined ? `${stat.rank}~${stat.rankMax}` : stat.rank}
                    </Text>
                    {stat.participantCount !== undefined && (
                      <Text
                        variant="bodySmall"
                        style={[tabularNumStyle, { color: tokens.textMuted }]}
                      >
                        / {stat.participantCount}
                      </Text>
                    )}
                  </View>
                )}
                {stat.rank === undefined && stat.participantCount !== undefined && (
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-end' }}>
                    <Text
                      variant="headlineSmall"
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[tabularNumStyle, { fontWeight: '700', flexShrink: 1 }]}
                    >
                      {stat.participantCount}
                    </Text>
                  </View>
                )}
                {rate !== undefined && (
                  <Text variant="bodySmall" style={[tabularNumStyle, { color: tokens.accent }]}>
                    击败率 {rate}%
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

function MarkedSheetSection({
  cacheAccountId,
  revision,
  examId,
  subjectId,
  reportId,
  emptyText,
  renderHeader,
  onPress,
  onLongPress,
}: {
  cacheAccountId: string;
  revision: string;
  examId: string;
  subjectId: string;
  reportId?: string;
  emptyText?: string;
  renderHeader: (notice: ReactNode) => ReactNode;
  onPress: (sheets: AnswerSheet[], index: number) => void;
  onLongPress: (sheet: AnswerSheet) => void;
}) {
  const client = useQueryClient();
  const {
    data: sheets,
    isPending,
    error,
    refetch,
  } = useQuery(
    watermarkedAnswerSheetsQueryOptions(
      client,
      cacheAccountId,
      revision,
      examId,
      subjectId,
      reportId,
    ),
  );
  const pages = error ? [] : (sheets ?? []);
  const notice = isPending ? null : pages.length ? (
    <Text>平台未提供逐题得分，可查看带分数标注的答题卡（双击放大）：</Text>
  ) : error ? (
    <View style={{ gap: 8 }}>
      <Text>答题卡加载失败。</Text>
      <Button compact onPress={() => void refetch()}>
        重试
      </Button>
    </View>
  ) : emptyText ? (
    <Text>{emptyText}</Text>
  ) : null;
  return (
    <FlatList
      data={pages}
      initialNumToRender={3}
      maxToRenderPerBatch={3}
      windowSize={5}
      contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 8 }}
      keyExtractor={(sheet, index) => `${sheet.subject}-${sheet.url}-${index}`}
      ListHeaderComponent={<View style={{ gap: 12 }}>{renderHeader(notice)}</View>}
      renderItem={({ item: sheet, index }) => (
        <Card>
          <Pressable
            accessibilityRole="imagebutton"
            accessibilityLabel={`双击放大第 ${index + 1} 页带分数标注的答题卡`}
            onPress={() => onPress(pages, index)}
            onLongPress={() => onLongPress(sheet)}
          >
            <AdaptiveSheetImage sheet={sheet} cacheAccountId={cacheAccountId} />
          </Pressable>
        </Card>
      )}
    />
  );
}

function EmbeddedSheetGallery({
  accountId,
  revision,
  examId,
  subjectId,
  subjectName,
  reportId,
  hasPapers,
  sheetKind,
  onChangeKind,
  header,
  onLongPress,
}: {
  accountId: string;
  revision?: string;
  examId: string;
  subjectId: string;
  subjectName: string;
  reportId?: string;
  hasPapers: boolean;
  sheetKind: SheetKind;
  onChangeKind: (kind: SheetKind) => void;
  header: ReactNode;
  onLongPress: (sheet: AnswerSheet) => void;
}) {
  const tokens = useBentoTheme();
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<{ sheets: AnswerSheet[]; index: number }>();
  const [archivedSheets, setArchivedSheets] = useState<AnswerSheet[]>();
  const [imageErrors, setImageErrors] = useState<Map<AnswerSheet, string>>(() => new Map());
  const answerOptions = answerSheetsQueryOptions(
    queryClient,
    accountId,
    revision,
    examId,
    subjectId,
    reportId,
  );
  const paperOptions = paperImagesQueryOptions(
    queryClient,
    accountId,
    revision,
    examId,
    subjectId,
    reportId,
  );
  const answerQuery = useQuery({
    ...answerOptions,
    enabled: sheetKind === 'answer',
  });
  const paperQuery = useQuery({
    ...paperOptions,
    enabled: hasPapers && sheetKind === 'paper',
  });
  const currentQuery = sheetKind === 'paper' && hasPapers ? paperQuery : answerQuery;
  const sheets = currentQuery.data ?? [];
  const viewing = preview?.sheets === sheets ? preview : undefined;

  function showArchive() {
    setPreview(undefined);
    setArchivedSheets(sheets);
  }

  const ready = !currentQuery.isPending && !currentQuery.error && archivedSheets !== sheets;
  return (
    <>
      <FlatList
        data={ready ? sheets : []}
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={5}
        contentContainerStyle={{ padding: 16, gap: spacing.md, paddingBottom: 24 }}
        keyExtractor={(sheet, index) => `${sheet.subject}-${sheet.url}-${index}`}
        ListHeaderComponent={
          <View style={{ gap: spacing.md }}>
            {header}
            {hasPapers ? (
              <SegmentedControl<SheetKind>
                accessibilityLabel="图片类型"
                value={sheetKind}
                onChange={onChangeKind}
                options={[
                  { value: 'answer', label: '答题卡' },
                  { value: 'paper', label: '试卷原卷' },
                ]}
              />
            ) : null}

            {currentQuery.isPending ? (
              <LoadingState
                label={sheetKind === 'paper' ? '正在加载试卷原卷…' : '正在加载答题卡…'}
              />
            ) : currentQuery.error ? (
              <ErrorCard
                error={currentQuery.error}
                retry={() => void currentQuery.refetch()}
                accountId={accountId}
              />
            ) : archivedSheets === sheets ? (
              <Card>
                <SheetArchiveNotice
                  accountId={accountId}
                  revision={revision}
                  examId={examId}
                  subjectId={subjectId}
                  retry={() => {
                    void currentQuery.refetch().then(() => setArchivedSheets(undefined));
                  }}
                  retryText="重新获取答题卡"
                />
              </Card>
            ) : !sheets.length ? (
              <EmptyState
                icon="image-off-outline"
                title={sheetKind === 'paper' ? '暂无试卷原卷' : '暂无答题卡'}
                description={
                  sheetKind === 'paper' ? missingPaperImagesMessage : '平台未提供本科目答题卡。'
                }
              />
            ) : null}
          </View>
        }
        renderItem={({ item: sheet, index }) => (
          <BentoCard padding="md" style={{ gap: 8 }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <Text variant="titleSmall" style={{ fontWeight: '700' }}>
                {sheets.length > 1 ? `${sheet.subject}（第 ${index + 1} 页）` : sheet.subject}
              </Text>
              <Text variant="bodySmall" style={{ color: tokens.accent }}>
                点击放大
              </Text>
            </View>
            <Pressable
              accessibilityRole="imagebutton"
              accessibilityLabel={`放大查看第 ${index + 1} 页`}
              onPress={() => setPreview({ sheets, index })}
              onLongPress={() => onLongPress(sheet)}
            >
              <AdaptiveSheetImage
                sheet={sheet}
                cacheAccountId={accountId}
                onError={
                  sheetKind === 'answer'
                    ? (message = sheetImageFailureMessage) => {
                        if (message === archivedSheetMessage) showArchive();
                        else setImageErrors((previous) => new Map(previous).set(sheet, message));
                      }
                    : undefined
                }
                onLoaded={() => {
                  setImageErrors((previous) => {
                    if (!previous.has(sheet)) return previous;
                    const next = new Map(previous);
                    next.delete(sheet);
                    return next;
                  });
                }}
              />
            </Pressable>
            {imageErrors.has(sheet) ? <Text>{imageErrors.get(sheet)}</Text> : null}
          </BentoCard>
        )}
      />
      <SheetViewerModal
        sheets={viewing?.sheets}
        initialIndex={viewing?.index}
        kind={sheetKind === 'paper' ? '原卷' : '答题卡'}
        subjectName={subjectName}
        cacheAccountId={accountId}
        onDismiss={() => setPreview(undefined)}
        onLongPress={onLongPress}
        onImageError={(message) => {
          if (sheetKind === 'answer' && message === archivedSheetMessage) showArchive();
        }}
      />
    </>
  );
}

export default function Subject() {
  const tokens = useBentoTheme();
  const {
    accountId,
    examId,
    subjectId,
    subject,
    examName: selectedExamName,
    reportId,
  } = useLocalSearchParams<{
    accountId: string;
    examId: string;
    subjectId: string;
    subject: string;
    examName?: string;
    reportId?: string;
  }>();
  const { accounts } = useAccounts();
  const account = accounts.find((item) => item.id === accountId);
  const revision = account?.revision;
  const queryClient = useQueryClient();
  const [selectedTab, setSelectedTab] = useState<SubjectTab>();
  const [sheetKind, setSheetKind] = useState<SheetKind>('answer');
  const [questionFilter, setQuestionFilter] = useState<QuestionFilter>('all');
  const [expanded, setExpanded] = useState(true);
  const [zoom, setZoom] = useState<{
    sheets: AnswerSheet[];
    index: number;
    kind: '答题卡' | '作文';
  }>();
  const [actions, setActions] = useState<AnswerSheet>();
  const [questionImage, setQuestionImage] = useState<QuestionImageSelection>();
  const query = useQuery(
    subjectQueryOptions(queryClient, accountId, revision, examId, subjectId, subject, reportId),
  );
  const examQuery = useQuery({
    ...examResultQueryOptions(accountId, revision, examId, reportId),
    enabled: false,
  });
  const examName = examDisplayName(examQuery.data, selectedExamName);
  const provider = account ? providerRegistry.get(account.providerId) : undefined;
  const hasEssay = query.data?.providerContext?.hasEssayInfo === 'true';
  const essaySupported = provider?.getEssayDetail !== undefined;
  const essayKey = JSON.stringify([accountId, revision, examId, subjectId, reportId]);
  const essayQuery = useQuery(
    essayQueryOptions(
      queryClient,
      accountId,
      revision,
      examId,
      subjectId,
      hasEssay && essaySupported && (selectedTab === undefined || selectedTab === 'overview'),
      reportId,
    ),
  );
  const statisticsQuery = useQuery(
    subjectStatisticsQueryOptions(
      queryClient,
      accountId,
      revision,
      examId,
      subjectId,
      provider?.getSubjectStatistics !== undefined,
      reportId,
    ),
  );
  const allQuestions = useMemo(
    () => flattenQuestions(query.data?.questions ?? []),
    [query.data?.questions],
  );
  const questions = useMemo(() => {
    if (questionFilter === 'wrong') return allQuestions.filter(isWrongQuestion);
    if (questionFilter === 'objective')
      return allQuestions.filter((question) => question.kind === 'objective');
    if (questionFilter === 'subjective')
      return allQuestions.filter((question) => question.kind === 'subjective');
    return allQuestions;
  }, [allQuestions, questionFilter]);
  const openQuestionImage = useCallback(
    (question: QuestionScore, kind: QuestionImageKind) => setQuestionImage({ question, kind }),
    [setQuestionImage],
  );
  const handleSheetPress = useDoubleTap<NonNullable<typeof zoom>>(setZoom);

  if (query.isPending)
    return (
      <Screen>
        <Header title={subject ?? '科目详情'} subtitle={examName} back />
        <LoadingState label="正在加载科目详情…" />
      </Screen>
    );
  if (!revision || !query.data || (query.error && !isNetworkError(query.error)))
    return (
      <Screen>
        <Header title={subject ?? '科目详情'} subtitle={examName} back />
        <Body>
          <ErrorCard error={query.error} retry={() => void query.refetch()} accountId={accountId} />
        </Body>
      </Screen>
    );

  const detail = query.data;
  const essaySections = detail.reportSections?.filter((section) => section.placement === 'essay');
  const reportSections = detail.reportSections?.filter((section) => section.placement !== 'essay');
  const originalScore =
    detail.originalScore ??
    (detail.providerContext?.originalScore && detail.providerContext.scaledScore
      ? Number(detail.providerContext.originalScore)
      : undefined);
  const gradePercentile = detail.providerContext?.gradePercentile;
  const essayAvg = detail.providerContext?.essayAvg;
  const essayMax = detail.providerContext?.essayMax;
  const answerDetailsEmptyText = detail.questionNotice
    ? undefined
    : provider?.getWatermarkedAnswerSheets !== undefined
      ? '平台未提供本科目的答题卡与逐题得分。'
      : '平台未提供本科目的逐题得分。';

  const hasOverview = Boolean(
    detail.chapterAnalysis?.length ||
    detail.abilityAnalysis?.length ||
    detail.abilityScoreAnalysis?.length ||
    reportSections?.length ||
    essaySections?.length ||
    (hasEssay && essaySupported) ||
    essayQuery.data?.prompt ||
    essayQuery.data?.answerSheets?.length,
  );
  const hasPapers = provider?.getPaperImages !== undefined;
  const tabs: { value: SubjectTab; label: string }[] = [
    ...(hasOverview ? [{ value: 'overview' as const, label: '概览分析' }] : []),
    { value: 'questions', label: '逐题明细' },
    { value: 'sheets', label: hasPapers ? '答题卡/原卷' : '答题卡' },
  ];
  const defaultTab: SubjectTab = hasOverview ? 'overview' : 'questions';
  const activeTab: SubjectTab =
    selectedTab && tabs.some((tab) => tab.value === selectedTab) ? selectedTab : defaultTab;

  const hasTypedQuestions = allQuestions.some(
    (question) => question.kind === 'objective' || question.kind === 'subjective',
  );
  const filterOptions: { value: QuestionFilter; label: string }[] = [
    { value: 'all', label: '全部' },
    { value: 'wrong', label: '仅错题' },
    ...(hasTypedQuestions
      ? [
          { value: 'objective' as const, label: '客观题' },
          { value: 'subjective' as const, label: '主观题' },
        ]
      : []),
  ];

  const virtual = activeTab === 'questions' && allQuestions.length > 24;
  const markedSheets =
    activeTab === 'questions' &&
    !detail.questions?.length &&
    !!provider?.getWatermarkedAnswerSheets;
  const renderContent = (markedNotice?: ReactNode) => (
    <>
      {query.error && (
        <StatusBanner
          tone="warn"
          icon="refresh"
          text="刷新失败，当前显示上次成绩。点击重试"
          onPress={() => void query.refetch({ cancelRefetch: false })}
        />
      )}
      <Card>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8 }}>
          {detail.score !== undefined && (
            <Text variant="headlineMedium" style={[tabularNumStyle, { fontWeight: '700' }]}>
              {detail.score}
              {detail.maxScore !== undefined && (
                <Text variant="bodyMedium" style={[tabularNumStyle, { color: tokens.textMuted }]}>
                  {' '}
                  / {detail.maxScore}
                </Text>
              )}
            </Text>
          )}
          <GradeBadge
            providerId={account?.providerId}
            grade={detail.grade}
            percentile={gradePercentile}
            style={{ paddingBottom: 6 }}
          />
          {originalScore !== undefined && originalScore !== detail.score ? (
            <Text
              variant="bodySmall"
              style={[tabularNumStyle, { paddingBottom: 4, color: tokens.textMuted }]}
            >
              原始 {originalScore}
            </Text>
          ) : null}
        </View>
        {essayAvg !== undefined && (
          <Text style={[tabularNumStyle, { color: tokens.textMuted }]}>
            作文：学校均分 {essayAvg}
            {essayMax !== undefined ? ` · 最高分 ${essayMax}` : ''}
          </Text>
        )}
        <SubjectStatistics
          statistics={
            statisticsQuery.data?.length
              ? [...(detail.statistics ?? []), ...statisticsQuery.data]
              : detail.statistics
          }
          defeatRates={detail.defeatRates}
        />
      </Card>

      <SegmentedControl<SubjectTab>
        accessibilityLabel="单科视图切换"
        value={activeTab}
        onChange={(tab) => {
          setSelectedTab(tab);
          setExpanded(true);
        }}
        options={tabs}
      />

      {activeTab === 'overview' ? (
        <>
          <ChapterAnalysis items={detail.chapterAnalysis} />
          <AnalysisCard title="学习能力" items={detail.abilityAnalysis} />
          <AnalysisCard title="能力分数" items={detail.abilityScoreAnalysis} />
          <ReportSections sections={reportSections} />
          <EssaySection
            key={essayKey}
            essay={essayQuery.data}
            sections={essaySections}
            available={hasEssay && essaySupported}
            pending={hasEssay && essaySupported && essayQuery.isPending}
            failed={essayQuery.isError}
            onRetry={() => void essayQuery.refetch()}
            onView={(sheets, index) => setZoom({ sheets, index, kind: '作文' })}
          />
        </>
      ) : activeTab === 'questions' ? (
        <AnswerDetailsCard expanded={expanded} toggle={() => setExpanded((value) => !value)}>
          {!!detail.questions?.length && (
            <FilterChips
              value={questionFilter}
              onChange={setQuestionFilter}
              options={filterOptions}
            />
          )}
          {detail.questionNotice && <Text>{detail.questionNotice}</Text>}
          {!virtual && (
            <QuestionScoreGroups
              questions={questions}
              summaries={detail.questionScoreSummaries}
              onViewImage={openQuestionImage}
            />
          )}
          {!detail.questions?.length ? (
            markedSheets ? (
              markedNotice
            ) : answerDetailsEmptyText ? (
              <Text>{answerDetailsEmptyText}</Text>
            ) : null
          ) : !questions.length ? (
            <Text style={{ color: tokens.textMuted }}>没有符合条件的题目。</Text>
          ) : null}
        </AnswerDetailsCard>
      ) : null}
    </>
  );
  return (
    <Screen>
      <DetailHeader
        title={detail.subject}
        subtitle={examName}
        label="科目ID"
        value={
          detail.displaySubjectId ??
          [detail.subjectId, subjectId].find(
            (id) => id?.trim() && id !== detail.subject && id !== subject,
          )
        }
        unavailable={`当前Provider【${provider?.metadata?.name ?? account?.providerId}】不支持获取科目ID。`}
      />
      {activeTab === 'sheets' ? (
        <EmbeddedSheetGallery
          key={JSON.stringify([accountId, revision, examId, subjectId, reportId, sheetKind])}
          accountId={accountId}
          revision={revision}
          examId={examId}
          subjectId={detail.subjectId || subjectId}
          subjectName={detail.subject}
          reportId={reportId}
          hasPapers={hasPapers}
          sheetKind={sheetKind}
          onChangeKind={setSheetKind}
          header={renderContent()}
          onLongPress={setActions}
        />
      ) : markedSheets && expanded ? (
        <MarkedSheetSection
          cacheAccountId={accountId}
          revision={revision}
          examId={examId}
          subjectId={subjectId}
          reportId={reportId}
          emptyText={answerDetailsEmptyText}
          renderHeader={renderContent}
          onPress={(sheets, index) => handleSheetPress({ sheets, index, kind: '答题卡' })}
          onLongPress={setActions}
        />
      ) : virtual ? (
        <QuestionScoreGroups
          header={<View style={{ gap: 12 }}>{renderContent()}</View>}
          collapsed={!expanded}
          questions={questions}
          summaries={detail.questionScoreSummaries}
          onViewImage={openQuestionImage}
        />
      ) : (
        <Body>{renderContent()}</Body>
      )}
      <QuestionImagePreview
        selection={questionImage}
        accountId={accountId}
        revision={revision}
        examId={examId}
        subjectId={detail.subjectId}
        subjectName={detail.subject}
        reportId={reportId}
        headers={detail.answerSheets?.find((sheet) => sheet.headers)?.headers}
        onDismiss={() => setQuestionImage(undefined)}
        onLongPress={setActions}
      />
      <SheetViewerModal
        sheets={zoom?.sheets}
        initialIndex={zoom?.index}
        subjectName={detail.subject}
        kind={zoom?.kind}
        cacheAccountId={accountId}
        onDismiss={() => setZoom(undefined)}
        onLongPress={setActions}
      />
      <SheetActionsSheet
        sheet={actions}
        cacheAccountId={accountId}
        onDismiss={() => setActions(undefined)}
      />
    </Screen>
  );
}
