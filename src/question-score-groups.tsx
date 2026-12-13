import { memo, useMemo, type ReactElement } from 'react';
import { FlatList, View } from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';
import type { QuestionScore, QuestionScoreSummary } from './domain/models';
import { bentoTokens, radius, spacing, tabularNumStyle } from './theme';

export type QuestionImageKind = 'student' | 'answer' | 'stem';
type ImageHandler = (question: QuestionScore, kind: QuestionImageKind) => void;

const QuestionRow = memo(function QuestionRow({
  question,
  onViewImage,
}: {
  question: QuestionScore;
  onViewImage?: ImageHandler;
}) {
  const tokens = bentoTokens(useTheme());
  const result = [
    question.score,
    question.maxScore !== undefined ? `/ ${question.maxScore}` : undefined,
  ]
    .filter((value): value is string | number => value !== undefined)
    .join(' ');
  const wrong =
    question.myAnswer !== undefined &&
    question.answer !== undefined &&
    question.myAnswer !== question.answer;
  const correct =
    question.myAnswer !== undefined &&
    question.answer !== undefined &&
    question.myAnswer === question.answer;
  const fullScore =
    question.score !== undefined &&
    question.maxScore !== undefined &&
    question.maxScore > 0 &&
    question.score >= question.maxScore;
  const zeroScore =
    question.score !== undefined &&
    question.maxScore !== undefined &&
    question.maxScore > 0 &&
    question.score <= 0;
  const partialScore =
    question.score !== undefined &&
    question.maxScore !== undefined &&
    question.score > 0 &&
    question.score < question.maxScore;

  const statusColor =
    wrong || zeroScore
      ? tokens.bad
      : correct || fullScore
        ? tokens.good
        : partialScore
          ? tokens.warn
          : tokens.cardBorder;
  const scoreColor =
    wrong || zeroScore
      ? tokens.bad
      : correct || fullScore
        ? tokens.good
        : partialScore
          ? tokens.warn
          : tokens.text;

  const answerText =
    question.kind === 'objective' &&
    (question.myAnswer !== undefined || question.answer !== undefined)
      ? `${question.myAnswer !== undefined ? `我的答案 ${question.myAnswer}` : '未作答'}${question.answer !== undefined ? ` · 正确答案 ${question.answer}` : ''}`
      : undefined;
  const context = question.providerContext;
  const inlineAverage =
    question.kind === 'subjective' && question.questionType ? context?.schoolAverage : undefined;
  const details = [
    ['实测难度', context?.difference],
    ['校均', inlineAverage ? undefined : context?.schoolAverage],
    ['班均', context?.classAverage],
  ].filter(([, value]) => value !== undefined && value !== '');
  const resource = (value?: string) => !!value && /^https?:\/\//i.test(value);

  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 10,
        padding: 10,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: tokens.cardBorder,
        backgroundColor: tokens.subtleSurface,
      }}
    >
      <View
        style={{
          width: 4,
          borderRadius: radius.pill,
          backgroundColor: statusColor,
        }}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Text variant="titleSmall" style={{ flex: 1, fontWeight: '600', color: tokens.text }}>
            {question.label}
          </Text>
          {result ? (
            <Text
              variant="titleSmall"
              style={[tabularNumStyle, { fontWeight: '700', color: scoreColor }]}
            >
              {result}
            </Text>
          ) : null}
        </View>
        {(question.questionType || question.difficultyLabel) && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {question.questionType && (
              <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
                {question.questionType}
              </Text>
            )}
            {inlineAverage ? (
              <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
                校均 {inlineAverage}
              </Text>
            ) : null}
            {question.difficultyLabel && (
              <Text
                accessibilityLabel={`难度 ${question.difficultyLabel}`}
                variant="labelSmall"
                style={{
                  borderRadius: radius.pill,
                  overflow: 'hidden',
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  backgroundColor: tokens.accentContainer,
                  color: tokens.onAccentContainer,
                }}
              >
                {question.difficultyLabel}
              </Text>
            )}
          </View>
        )}
        {question.stepScores?.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 4 }}>
            {question.stepScores.map(({ label, score: value }, index) => (
              <View
                key={index}
                accessible
                accessibilityLabel={`${label}，${value}分`}
                style={{
                  flexGrow: 1,
                  minWidth: 48,
                  maxWidth: 88,
                  alignItems: 'center',
                  padding: 6,
                  borderRadius: radius.sm,
                  backgroundColor: value === 0 ? tokens.badBg : tokens.card,
                }}
              >
                <Text variant="labelSmall" style={{ color: tokens.textMuted }}>
                  {label}
                </Text>
                <Text
                  variant="titleSmall"
                  style={[tabularNumStyle, { color: value === 0 ? tokens.bad : tokens.text }]}
                >
                  {`${value}分`}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {(answerText || details.length > 0) && (
          <Text
            variant="bodySmall"
            style={{
              color: wrong ? tokens.bad : correct ? tokens.good : tokens.textMuted,
            }}
          >
            {[answerText, details.map(([label, value]) => `${label} ${value}`).join(' · ')]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}
        {context?.knowledgePoint ? (
          <Text variant="bodySmall" style={{ color: tokens.textMuted }}>
            知识点：{context.knowledgePoint}
          </Text>
        ) : null}
        {onViewImage && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
            {context?.answerImageAvailable === 'true' && (
              <Button
                compact
                mode="contained-tonal"
                style={{ borderRadius: radius.sm }}
                onPress={() => onViewImage(question, 'student')}
                accessibilityLabel={`查看${question.label}作答`}
              >
                查看作答
              </Button>
            )}
            {question.kind === 'subjective' && resource(context?.correctAnswer) && (
              <Button
                compact
                mode="outlined"
                style={{ borderRadius: radius.sm }}
                onPress={() => onViewImage(question, 'answer')}
              >
                参考答案
              </Button>
            )}
            {resource(context?.testImage) && (
              <Button
                compact
                mode="outlined"
                style={{ borderRadius: radius.sm }}
                onPress={() => onViewImage(question, 'stem')}
              >
                查看题干
              </Button>
            )}
          </View>
        )}
      </View>
    </View>
  );
});

/** 汇总来自整科数据；questions 可以是筛选后的小题，不能据此重算或隐藏汇总。 */
export const QuestionScoreGroups = memo(function QuestionScoreGroups({
  header,
  collapsed,
  questions,
  summaries,
  onViewImage,
}: {
  header?: ReactElement;
  collapsed?: boolean;
  questions: QuestionScore[];
  summaries?: QuestionScoreSummary[];
  onViewImage?: ImageHandler;
}) {
  const rows = useMemo(() => {
    const groups: Record<NonNullable<QuestionScore['kind']> | 'other', QuestionScore[]> = {
      objective: [],
      subjective: [],
      other: [],
    };
    for (const question of questions) groups[question.kind ?? 'other'].push(question);
    const grouped = groups.objective.length || groups.subjective.length || summaries?.length;
    const itemsByKind: (
      { key: string; question: QuestionScore } | { key: string; title: string }
    )[] = [];
    for (const kind of ['objective', 'subjective', 'other'] as const) {
      const items = groups[kind];
      const summary = summaries?.find((item) => item.kind === kind);
      if (!items.length && !summary) continue;
      const label = kind === 'objective' ? '客观题' : kind === 'subjective' ? '主观题' : '其它题目';
      if (grouped)
        itemsByKind.push({
          key: kind,
          title: summary ? `${label}（${summary.score}/${summary.maxScore}）` : label,
        });
      for (const question of items) itemsByKind.push({ key: kind + ':' + question.id, question });
    }
    return itemsByKind;
  }, [questions, summaries]);
  const renderRow = (item: (typeof rows)[number]) =>
    'question' in item ? (
      <QuestionRow key={item.key} question={item.question} onViewImage={onViewImage} />
    ) : (
      <Text key={item.key} variant="titleSmall" style={[tabularNumStyle, { fontWeight: '700' }]}>
        {item.title}
      </Text>
    );
  if (!header) return <View style={{ gap: spacing.sm }}>{rows.map(renderRow)}</View>;
  return (
    <FlatList
      ListHeaderComponent={header}
      contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: spacing.sm }}
      data={collapsed ? [] : rows}
      renderItem={({ item }) => renderRow(item)}
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      windowSize={7}
    />
  );
});
