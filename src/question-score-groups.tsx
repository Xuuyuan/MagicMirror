import { memo } from 'react';
import { View } from 'react-native';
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
  const details = [
    ['实测难度', context?.difference],
    ['校均', context?.schoolAverage],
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
  questions,
  summaries,
  onViewImage,
}: {
  questions: QuestionScore[];
  summaries?: QuestionScoreSummary[];
  onViewImage?: ImageHandler;
}) {
  const groups: Record<NonNullable<QuestionScore['kind']> | 'other', QuestionScore[]> = {
    objective: [],
    subjective: [],
    other: [],
  };
  for (const question of questions) groups[question.kind ?? 'other'].push(question);
  const grouped = groups.objective.length || groups.subjective.length || summaries?.length;
  if (!grouped)
    return (
      <View style={{ gap: spacing.sm }}>
        {questions.map((question) => (
          <QuestionRow key={question.id} question={question} onViewImage={onViewImage} />
        ))}
      </View>
    );
  return (
    <View style={{ gap: spacing.md }}>
      {(['objective', 'subjective'] as const).map((kind) => {
        const items = groups[kind];
        const summary = summaries?.find((item) => item.kind === kind);
        if (!items.length && !summary) return null;
        return (
          <View key={kind} style={{ gap: spacing.sm }}>
            <Text variant="titleSmall" style={[tabularNumStyle, { fontWeight: '700' }]}>
              {kind === 'objective' ? '客观题' : '主观题'}
              {summary ? `（${summary.score}/${summary.maxScore}）` : ''}
            </Text>
            {items.map((question) => (
              <QuestionRow key={question.id} question={question} onViewImage={onViewImage} />
            ))}
          </View>
        );
      })}
      {groups.other.length > 0 && (
        <View style={{ gap: spacing.sm }}>
          <Text variant="titleSmall" style={{ fontWeight: '700' }}>
            其它题目
          </Text>
          {groups.other.map((question) => (
            <QuestionRow key={question.id} question={question} onViewImage={onViewImage} />
          ))}
        </View>
      )}
    </View>
  );
});
