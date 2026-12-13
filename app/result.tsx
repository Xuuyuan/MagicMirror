import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { List, Text } from 'react-native-paper';
import { InlineSelect } from '@/src/inline-select';
import { useAccounts } from '@/src/accounts-context';
import { CollapsibleCard, ScoreRing, StatusBanner, useBentoTheme } from '@/src/bento';
import type {
  DefeatRate,
  ExamReport,
  Ranking,
  SubjectScore,
  SubjectStatistic,
} from '@/src/domain/models';
import { GradeBadge } from '@/src/grade-badge';
import { formatGradeLabel } from '@/src/services/score-display';
import { ReportSections } from '@/src/report-sections';
import { isNetworkError } from '@/src/services/errors';
import { examDisplayName } from '@/src/services/exam-display';
import { examResultQueryOptions } from '@/src/services/queries';
import { formatRankText, formatRanking } from '@/src/services/ranking';
import { useAppStore } from '@/src/state/app';
import { radius, scoreRateColors, spacing, tabularNumStyle } from '@/src/theme';
import { DetailHeader } from '@/src/detail-header';
import { Badge, Body, Card, ErrorCard, Header, LoadingState, Screen } from '@/src/ui';

function RankingGrid({
  title,
  rankings,
  defeatRates,
}: {
  title?: string;
  rankings: Ranking[];
  defeatRates?: DefeatRate[];
}) {
  const tokens = useBentoTheme();
  return (
    <View style={{ gap: 8 }}>
      {title !== undefined && title !== '' && (
        <Text variant="titleMedium" style={{ fontWeight: '600' }}>
          {title}
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {rankings.map((item) => {
          const rate = defeatRates?.find((value) => value.scope === item.scope)?.value;
          return (
            <View
              key={`${title ?? ''}-${item.scope}-${item.rank}-${item.rankMax ?? ''}`}
              style={{
                flexGrow: 1,
                flexBasis: '30%',
                minWidth: 92,
                minHeight: 72,
                borderRadius: radius.md,
                padding: 10,
                backgroundColor: tokens.subtleSurface,
              }}
            >
              <Text variant="labelMedium" style={{ color: tokens.textMuted }}>
                {item.scope === 'class' ? '班级' : item.scope === 'grade' ? '学校' : '联考'}
                {item.estimate ? '（预估）' : ''}
              </Text>
              <View
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'flex-end',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  variant="headlineSmall"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={[tabularNumStyle, { fontWeight: '700', flexShrink: 1 }]}
                >
                  {formatRanking(item)}
                </Text>
                {item.total !== undefined && (
                  <Text variant="bodySmall" style={[tabularNumStyle, { color: tokens.textMuted }]}>
                    {`/ ${item.total}`}
                  </Text>
                )}
              </View>
              {rate !== undefined && (
                <Text variant="bodySmall" style={[tabularNumStyle, { color: tokens.accent }]}>
                  击败率 {rate}%
                </Text>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

function StatisticsGrid({ statistics }: { statistics: SubjectStatistic[] }) {
  const tokens = useBentoTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {statistics
        .filter((stat) => stat.averageScore !== undefined || stat.participantCount !== undefined)
        .map((stat) => (
          <View
            key={stat.scope}
            style={{
              flexGrow: 1,
              flexBasis: '30%',
              minWidth: 92,
              minHeight: 68,
              borderRadius: radius.md,
              padding: 10,
              backgroundColor: tokens.subtleSurface,
            }}
          >
            <Text variant="labelMedium" style={{ color: tokens.textMuted }}>
              {stat.scope === '总排名' ? '联考' : stat.scope === '年级' ? '学校' : stat.scope}
              {stat.averageScore !== undefined ? '均分' : '人数'}
            </Text>
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'flex-end',
                justifyContent: 'space-between',
              }}
            >
              {stat.averageScore !== undefined ? (
                <Text variant="titleLarge" style={[tabularNumStyle, { fontWeight: '700' }]}>
                  {stat.averageScore}
                </Text>
              ) : (
                <Text variant="titleLarge" style={[tabularNumStyle, { fontWeight: '700' }]}>
                  {stat.participantCount} 人
                </Text>
              )}
              {stat.averageScore !== undefined && stat.participantCount !== undefined && (
                <Text variant="bodySmall" style={[tabularNumStyle, { color: tokens.textMuted }]}>
                  / {stat.participantCount}
                </Text>
              )}
            </View>
          </View>
        ))}
    </View>
  );
}

function RankingSummary({
  rankings,
  ranking,
  defeatRates,
}: {
  rankings?: Ranking[];
  ranking?: Ranking;
  defeatRates?: DefeatRate[];
}) {
  if (rankings?.length) {
    const assigned = rankings.filter((item) => item.label?.startsWith('赋分'));
    const original = rankings.filter((item) => item.label?.startsWith('原始分'));
    const other = rankings.filter(
      (item) => !item.label?.startsWith('赋分') && !item.label?.startsWith('原始分'),
    );
    const otherTitle = assigned.length || original.length ? '其他排名' : undefined;
    return (
      <Card>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>
          排名
        </Text>
        <View style={{ gap: 16 }}>
          {assigned.length > 0 && (
            <RankingGrid title="赋分排名" rankings={assigned} defeatRates={defeatRates} />
          )}
          {original.length > 0 && (
            <RankingGrid title="原始分排名" rankings={original} defeatRates={defeatRates} />
          )}
          {other.length > 0 && (
            <RankingGrid title={otherTitle} rankings={other} defeatRates={defeatRates} />
          )}
        </View>
      </Card>
    );
  }
  return ranking ? (
    <Card>
      <Text variant="titleLarge" style={{ fontWeight: '700' }}>
        排名
      </Text>
      <RankingGrid rankings={[ranking]} defeatRates={defeatRates} />
    </Card>
  ) : null;
}

function SubjectRateBoard({
  subjects,
  onSelect,
}: {
  subjects: SubjectScore[];
  onSelect: (subject: SubjectScore) => void;
}) {
  const tokens = useBentoTheme();
  const scored = subjects.filter(
    (subject): subject is SubjectScore & { score: number; maxScore: number } =>
      subject.status !== 'absent' &&
      subject.score !== undefined &&
      subject.maxScore !== undefined &&
      subject.maxScore > 0,
  );
  if (scored.length < 2) return null;
  return (
    <CollapsibleCard title="各科得分率对比" defaultExpanded>
      <View style={{ gap: spacing.sm }}>
        {scored.map((subject, index) => {
          const ratio = Math.min(1, Math.max(0, subject.score / subject.maxScore));
          const pct = Math.round(ratio * 100);
          const { fg } = scoreRateColors(ratio, tokens);
          return (
            <Pressable
              key={`${subject.id ?? subject.subject}-${index}`}
              accessibilityRole="button"
              onPress={() => onSelect(subject)}
              style={({ pressed }) => [
                { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 2 },
                pressed ? { opacity: 0.72 } : null,
              ]}
            >
              <Text
                variant="labelMedium"
                numberOfLines={1}
                style={{ width: 52, fontWeight: '600', color: tokens.text }}
              >
                {subject.subject}
              </Text>
              <View
                style={{
                  flex: 1,
                  height: 8,
                  borderRadius: radius.pill,
                  backgroundColor: tokens.subtleSurface,
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    width: `${pct}%`,
                    height: 8,
                    borderRadius: radius.pill,
                    backgroundColor: fg,
                  }}
                />
              </View>
              <Text
                variant="labelMedium"
                style={[
                  tabularNumStyle,
                  { width: 42, textAlign: 'right', fontWeight: '700', color: tokens.text },
                ]}
              >
                {pct}%
              </Text>
            </Pressable>
          );
        })}
      </View>
    </CollapsibleCard>
  );
}

function SubjectCard({
  subject,
  onPress,
  providerId,
}: {
  subject: SubjectScore;
  onPress: () => void;
  providerId?: string;
}) {
  const tokens = useBentoTheme();
  const context = subject.providerContext;
  const absent = subject.status === 'absent';
  const hasRatio =
    !absent &&
    subject.score !== undefined &&
    subject.maxScore !== undefined &&
    subject.maxScore > 0;
  const ratio = hasRatio ? Math.min(1, Math.max(0, subject.score! / subject.maxScore!)) : 0;
  const barColor = hasRatio ? scoreRateColors(ratio, tokens).fg : tokens.cardBorder;
  const ranks = [
    { label: '班级', rank: context?.classRank, total: context?.classCount },
    { label: '学校', rank: context?.gradeRank, total: context?.gradeCount },
    { label: '联考', rank: context?.groupRank, total: context?.groupCount },
  ].filter(
    (item): item is { label: string; rank: string; total: string | undefined } =>
      item.rank !== undefined,
  );
  return (
    <Card compact style={absent ? { opacity: 0.65 } : undefined}>
      <Pressable
        disabled={absent}
        onPress={absent ? undefined : onPress}
        accessibilityRole="button"
        accessibilityState={{ disabled: absent }}
        accessibilityLabel={absent ? `${subject.subject}，缺考` : `查看${subject.subject}详情`}
        style={({ pressed }) => [
          { paddingVertical: 12, flexDirection: 'row', gap: 10 },
          pressed && !absent ? { opacity: 0.78 } : null,
        ]}
      >
        <View
          style={{
            width: 4,
            borderRadius: radius.pill,
            backgroundColor: barColor,
          }}
        />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 4 }}>
            <View
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                columnGap: 8,
                rowGap: 4,
              }}
            >
              <Text
                variant="titleMedium"
                numberOfLines={1}
                style={{ fontWeight: '700', maxWidth: '100%' }}
              >
                {subject.subject}
              </Text>
              {absent ? (
                <Badge label="缺考" />
              ) : (
                <GradeBadge
                  providerId={providerId}
                  grade={subject.grade}
                  percentile={context?.gradePercentile}
                  style={{ maxWidth: '100%' }}
                />
              )}
            </View>
            {!absent && (
              <List.Icon icon="chevron-right" style={{ margin: 0, width: 24, flexShrink: 0 }} />
            )}
          </View>
          {subject.score !== undefined && (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text
                variant="headlineSmall"
                numberOfLines={1}
                adjustsFontSizeToFit
                style={{ flexShrink: 1 }}
              >
                {subject.score}
                {subject.maxScore !== undefined && (
                  <Text variant="bodyMedium"> / {subject.maxScore}</Text>
                )}
              </Text>
              {context?.originalScore !== undefined && context.scaledScore !== undefined ? (
                <Text
                  variant="bodySmall"
                  numberOfLines={1}
                  style={[tabularNumStyle, { color: tokens.textMuted }]}
                >
                  {`原始 ${context.originalScore}`}
                </Text>
              ) : null}
            </View>
          )}
          {hasRatio ? (
            <View
              style={{
                height: 4,
                borderRadius: radius.pill,
                backgroundColor: tokens.subtleSurface,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  width: `${Math.round(ratio * 100)}%`,
                  height: 4,
                  borderRadius: radius.pill,
                  backgroundColor: barColor,
                }}
              />
            </View>
          ) : null}
          {ranks.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {ranks.map((item) => (
                <View
                  key={item.label}
                  style={{
                    flexGrow: 1,
                    flexBasis: '30%',
                    borderRadius: radius.sm,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    backgroundColor: tokens.subtleSurface,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                    }}
                  >
                    <Text variant="labelSmall" style={{ color: tokens.textMuted }}>
                      {item.label}
                    </Text>
                    <Text variant="titleSmall" style={[tabularNumStyle, { fontWeight: '600' }]}>
                      {formatRankText(item.rank)}
                      {item.total ? ` / ${item.total}` : ''}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </Pressable>
    </Card>
  );
}

function ReportPicker({
  reports,
  selected,
  onChange,
}: {
  reports: ExamReport[];
  selected?: ExamReport;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const options = useMemo(
    () => reports.map((report) => ({ value: report.id, label: report.name })),
    [reports],
  );
  return (
    <InlineSelect
      label={selected?.name ?? '选择报告'}
      value={selected?.id}
      options={options}
      open={open}
      onOpenChange={setOpen}
      onSelect={(id) => {
        if (id !== selected?.id) onChange(id);
      }}
    />
  );
}

export default function Result() {
  const tokens = useBentoTheme();
  const { accountId, examId, examName, examSubtitle } = useLocalSearchParams<{
    accountId: string;
    examId: string;
    examName?: string;
    examSubtitle?: string;
  }>();
  const { accounts } = useAccounts();
  const account = accounts.find((item) => item.id === accountId);
  const revision = account?.revision;
  const showAbsent = useAppStore((state) => state.showAbsentSubjects);
  const gradeMode = useAppStore((state) => state.septnetGradeDisplay);
  const showSubjectRateComparison = useAppStore((state) => state.showSubjectRateComparison);
  const dismissedNotices = useAppStore((state) => state.dismissedNotices);
  const dismissNotice = useAppStore((state) => state.dismissNotice);
  const [reportId, setReportId] = useState<string>();
  const query = useQuery(examResultQueryOptions(accountId, revision, examId, reportId));
  if (query.isPending)
    return (
      <Screen>
        <Header title="考试详情" back />
        <LoadingState label="正在加载考试成绩…" />
      </Screen>
    );
  if (!revision || !query.data || (query.error && !isNetworkError(query.error)))
    return (
      <Screen>
        <Header title="考试详情" back />
        <Body>
          <ErrorCard error={query.error} retry={() => void query.refetch()} accountId={accountId} />
        </Body>
      </Screen>
    );
  const result = query.data;
  const displayName = examDisplayName(result, examName) ?? '考试详情';
  const selectedReport =
    result.reports?.find((item) => item.id === (result.resolvedReportId ?? reportId)) ??
    result.reports?.[0];
  const noticeKey = result.notice ? `${result.examId}:${result.notice.id}` : undefined;
  const notice =
    result.notice && noticeKey && !dismissedNotices.includes(noticeKey) ? result.notice : undefined;

  const totalGrade = formatGradeLabel(
    account?.providerId,
    result.grade?.trim(),
    result.gradePercentile?.trim(),
    gradeMode,
  );
  const hasScore = result.totalScore !== undefined || result.originalTotalScore !== undefined;
  const showTotal = hasScore || !!totalGrade;
  const showParticipants =
    result.participantCount !== undefined &&
    !result.statistics?.some((stat) => stat.participantCount !== undefined);
  const showSummary =
    showTotal ||
    (result.reports?.length ?? 0) > 1 ||
    showParticipants ||
    !!result.publishedAt ||
    !!result.statistics?.length;
  const hasTotalRing =
    result.totalScore !== undefined &&
    result.maxTotalScore !== undefined &&
    result.maxTotalScore > 0;
  const totalRatio = hasTotalRing
    ? Math.min(1, Math.max(0, result.totalScore! / result.maxTotalScore!))
    : 0;
  const totalRingColor = hasTotalRing ? scoreRateColors(totalRatio, tokens).fg : tokens.accent;

  const openSubject = (subject: SubjectScore) => {
    router.push({
      pathname: '/subject',
      params: {
        accountId,
        examId,
        examName: displayName,
        ...(selectedReport ? { reportId: selectedReport.id } : {}),
        subjectId: subject.id ?? subject.subject,
        subject: subject.subject,
      },
    });
  };

  return (
    <Screen>
      <DetailHeader
        title={displayName}
        subtitle={examSubtitle !== displayName ? examSubtitle : undefined}
        label="考试ID"
        value={result.displayExamId ?? result.examId}
      />
      <Body>
        {query.error && (
          <StatusBanner
            tone="warn"
            icon="refresh"
            text="刷新失败，当前显示上次成绩。点击重试"
            onPress={() => void query.refetch({ cancelRefetch: false })}
          />
        )}
        {notice ? (
          <StatusBanner
            tone="warn"
            icon="information-outline"
            text={notice.text}
            onDismiss={() => {
              if (noticeKey) dismissNotice(noticeKey);
            }}
          />
        ) : null}
        {showSummary && (
          <Card>
            {result.reports && result.reports.length > 1 ? (
              <View style={{ gap: 8 }}>
                <Text variant="labelLarge">报告</Text>
                <ReportPicker
                  reports={result.reports}
                  selected={selectedReport}
                  onChange={setReportId}
                />
              </View>
            ) : null}

            {showTotal && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                {hasTotalRing ? (
                  <ScoreRing
                    progress={totalRatio}
                    size={64}
                    strokeWidth={6}
                    color={totalRingColor}
                  />
                ) : null}
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                  >
                    <Text variant="labelLarge" style={{ color: tokens.textMuted }}>
                      总分
                    </Text>
                    {totalGrade && <Badge label={totalGrade} />}
                  </View>
                  {hasScore && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'baseline',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      {result.totalScore !== undefined && (
                        <Text
                          variant="displaySmall"
                          style={[tabularNumStyle, { fontWeight: '700' }]}
                        >
                          {result.totalScore}
                          {result.maxTotalScore !== undefined && (
                            <Text
                              variant="bodyMedium"
                              style={[tabularNumStyle, { color: tokens.textMuted }]}
                            >
                              {' '}
                              / {result.maxTotalScore}
                            </Text>
                          )}
                        </Text>
                      )}
                      {result.originalTotalScore !== undefined ? (
                        <Text
                          variant="bodySmall"
                          style={[tabularNumStyle, { color: tokens.textMuted }]}
                        >
                          原始 {result.originalTotalScore}
                        </Text>
                      ) : null}
                    </View>
                  )}
                </View>
              </View>
            )}

            {showParticipants ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={tabularNumStyle}>考生人数 {result.participantCount} 人</Text>
                {result.isUnion !== undefined && (
                  <Badge
                    label={result.isUnion ? '联考' : '校考'}
                    tone={result.isUnion ? 'primary' : 'default'}
                  />
                )}
              </View>
            ) : null}
            {result.publishedAt && (
              <Text variant="bodySmall" style={[tabularNumStyle, { color: tokens.textMuted }]}>
                发布时间 {result.publishedAt}
              </Text>
            )}
            {result.statistics?.length ? <StatisticsGrid statistics={result.statistics} /> : null}
          </Card>
        )}
        <RankingSummary
          rankings={result.rankings}
          ranking={result.ranking}
          defeatRates={result.defeatRates}
        />
        {showSubjectRateComparison ? (
          <SubjectRateBoard subjects={result.subjects} onSelect={openSubject} />
        ) : null}
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            rowGap: 12,
          }}
        >
          {result.subjects
            .filter((subject) => showAbsent || subject.status !== 'absent')
            .sort((a, b) => Number(a.status === 'absent') - Number(b.status === 'absent'))
            .map((subject, index) => {
              const context = subject.providerContext;
              const hasRanks =
                context?.classRank !== undefined ||
                context?.gradeRank !== undefined ||
                context?.groupRank !== undefined;
              return (
                <View
                  key={`${subject.id ?? subject.subject}-${index}`}
                  style={{ width: hasRanks || result.subjects.length === 1 ? '100%' : '48%' }}
                >
                  <SubjectCard
                    subject={subject}
                    providerId={account?.providerId}
                    onPress={() => openSubject(subject)}
                  />
                </View>
              );
            })}
        </View>
        <ReportSections sections={result.reportSections} />
      </Body>
    </Screen>
  );
}
