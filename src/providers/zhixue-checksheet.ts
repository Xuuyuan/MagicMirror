import { z } from 'zod';
import type { AnswerSheet, ImageRegion, QuestionScore, SubjectScore } from '../domain/models';
import { ProviderError } from '../domain/models';
import { numericScore, parseValidated } from './codec';
import { zhixueRegions } from './zhixue-regions';

const metric = z.union([z.number().finite(), z.string()]).nullish();
const topicNumber = z.union([z.number().int().positive(), z.string().min(1)]);
// Official subtopic identifiers may be negative sentinel integers; they are not scores.
const subTopicIndex = z.union([z.number().int(), z.string()]);
const subTopicSchema = z.object({
  subTopicIndex: subTopicIndex.optional(),
  score: metric,
  stepRecords: z
    .array(
      z.object({ stepNum: z.number().int().positive(), score: z.number().finite().nonnegative() }),
    )
    .min(1)
    .max(100)
    .optional()
    .catch(undefined),
});

function verifiedSteps(record: z.infer<typeof topicSchema>, titles?: Record<string, unknown>) {
  const steps = record.subTopics?.length === 1 ? record.subTopics[0].stepRecords : undefined;
  const total = score(record.score);
  if (!steps || total === undefined || steps.some((step, i) => step.stepNum !== i + 1))
    return undefined;
  const sum = steps.reduce((value, step) => value + step.score, 0);
  if (Math.abs(sum - total) >= 1e-6) return undefined;
  const subIndex = record.subTopics?.[0].subTopicIndex;
  return steps.map(({ stepNum, score }) => {
    const title =
      record.topicNumber != null && subIndex != null
        ? titles?.[`${record.topicNumber}(${subIndex})(${stepNum})`]
        : undefined;
    const label = typeof title === 'string' ? title.trim() : '';
    return { label: label || `第${stepNum}步`, score };
  });
}
const topicSchema = z.object({
  topicNumber: topicNumber.optional(),
  dispTitle: z.union([z.string(), z.number()]).nullish(),
  score: metric,
  standardScore: metric,
  isCandidate: z.boolean().optional(),
  isSelected: z.boolean().optional(),
  subTopics: z.array(subTopicSchema).max(1000).optional(),
  answerType: z.string().nullish(),
  answer: z.string().nullish(),
});
const sheetDataSchema = z.object({
  userAnswerRecordDTO: z.object({ answerRecordDetails: z.array(topicSchema).max(10000) }),
  answerSheetLocationDTO: z.unknown().optional(),
});
const locationSchema = z.object({
  pageSheets: z.array(z.object({ sections: z.array(z.unknown()).nullish() })).max(1000),
});
const sectionSchema = z.object({
  type: z.string(),
  contents: z.object({
    branch: z
      .array(
        z.object({
          ixList: z
            .array(z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/)]))
            .max(10000),
        }),
      )
      .max(1000),
  }),
});
const cutBlockSchema = z
  .array(
    z.object({
      topicNumber,
      cutBlocks: z
        .array(
          z.object({
            subTopicIndex,
            subTopicScore: metric,
            dispTopic: z.union([z.string(), z.number()]).nullish(),
          }),
        )
        .max(1000),
    }),
  )
  .max(10000);
const responseSchema = z.object({
  markingTopicDetail: z.record(z.string(), z.unknown()).optional().catch(undefined),
  sheetDatas: z.unknown().optional(),
  sheetImages: z.unknown().optional(),
  cutBlockDetail: z.unknown().optional(),
  showSingleTopicScore: z.boolean().optional(),
  examType: z.string().optional(),
});
const imageResponseSchema = responseSchema.pick({ sheetImages: true });

function parse<T>(schema: z.ZodType<T>, value: unknown, section: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  // Schema-owned field names/types only; never include response values or Zod's raw message.
  const path = issue.path.map(String).join('.') || 'root';
  const expected = issue.code === 'invalid_type' ? issue.expected : issue.code;
  throw new ProviderError(
    'UNKNOWN',
    `智学网答题卡格式已变化（${section}.${path}，${expected}），请稍后重试`,
  );
}
function json(value: unknown, section: string): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new ProviderError('UNKNOWN', `智学网答题卡格式已变化（${section}，JSON），请稍后重试`);
  }
}
function score(value: z.infer<typeof metric>): number | undefined {
  return typeof value === 'number'
    ? value >= 0
      ? value
      : undefined
    : numericScore(value ?? undefined);
}

function questionKinds(location: unknown): Map<number, QuestionScore['kind']> {
  const kinds = new Map<number, QuestionScore['kind']>();
  const parsed = locationSchema.safeParse(location);
  if (!parsed.success) return kinds;
  for (const page of parsed.data.pageSheets) {
    for (const raw of page.sections ?? []) {
      const section = sectionSchema.safeParse(raw);
      if (!section.success) continue;
      let kind: QuestionScore['kind'];
      switch (section.data.type) {
        case 'SingleChoice':
        case 'MultiChoice':
        case 'Object':
          kind = 'objective';
          break;
        case 'AnswerQuestion':
          kind = 'subjective';
          break;
        default:
          continue;
      }
      for (const branch of section.data.contents.branch) {
        for (const position of branch.ixList) {
          // The official client reads answerRecordDetails[ix - 1], not topicNumber == ix.
          const index = Number(position) - 1;
          kinds.set(index, kinds.has(index) && kinds.get(index) !== kind ? undefined : kind);
        }
      }
    }
  }
  return kinds;
}

/** 仅保留可见题目的区域、页序和标题。签名地址始终使用本次接口响应。 */
export type ZhixueQuestionIndex = Map<
  string,
  { pageIndex: number; region: ImageRegion; caption: string }[]
>;

function parseSheet(
  raw: unknown,
  subjectId: string,
  subject: string,
  questionIndex?: ZhixueQuestionIndex,
  requestedId?: string,
): {
  questions: QuestionScore[];
  questionNotice?: string;
  images: AnswerSheet[];
} {
  const data = parse(responseSchema, raw, '响应');
  let images: AnswerSheet[] = [];
  try {
    images = zhixueSheets(data, subjectId, subject);
  } catch (error) {
    // 图片元数据不可用时保留逐题成绩，图片错误由独立整页查询处理。
    if (!(error instanceof ProviderError)) throw error;
  }
  if (data.showSingleTopicScore !== true || data.examType === 'homework_no_scoring') {
    return {
      images,
      questions: [],
      questionNotice: '智学网未开放本场考试的单题得分，可单独查看已开放的答题卡。',
    };
  }
  if (data.sheetDatas == null || data.sheetDatas === '')
    return { images, questions: [], questionNotice: '智学网暂无逐题得分记录，可单独查看答题卡。' };
  const sheetData = parse(sheetDataSchema, json(data.sheetDatas, 'sheetDatas'), '逐题记录');
  const records = sheetData.userAnswerRecordDTO.answerRecordDetails;
  const kinds = questionKinds(sheetData.answerSheetLocationDTO);
  const regions = images.length
    ? zhixueRegions(sheetData.answerSheetLocationDTO, records.length, images.length)
    : undefined;
  const imageOwners = new Map<string, number>();
  const regionKeys = new Map<number, string>();
  records.forEach((record, index) => {
    if (record.isCandidate && !record.isSelected) return;
    const kind = kinds.get(index) ?? (record.answerType === 's02Image' ? 'subjective' : undefined);
    if (kind !== 'subjective' || (record.answerType != null && record.answerType !== 's02Image'))
      return;
    const entries = regions?.get(index);
    if (!entries?.length) return;
    const key = JSON.stringify(entries.map((entry) => [entry.pageIndex, entry.region]));
    regionKeys.set(index, key);
    imageOwners.set(key, index);
  });
  const blocks =
    data.cutBlockDetail == null || data.cutBlockDetail === ''
      ? []
      : parse(cutBlockSchema, json(data.cutBlockDetail, 'cutBlockDetail'), '子题');
  type Cut = (typeof blocks)[number]['cutBlocks'][number];
  const cuts = new Map<string, Map<string, Cut>>();
  for (const block of blocks) {
    const key = String(block.topicNumber);
    if (cuts.has(key)) continue;
    const children = new Map<string, Cut>();
    for (const cut of block.cutBlocks) {
      const subId = String(cut.subTopicIndex);
      if (!children.has(subId)) children.set(subId, cut);
    }
    cuts.set(key, children);
  }
  const questions: QuestionScore[] = [];
  records.forEach((record, index) => {
    if (record.isCandidate && !record.isSelected) return;
    const id = String(record.topicNumber ?? index + 1);
    const label = String(record.dispTitle ?? id).trim() || id;
    const kind =
      kinds.get(index) ??
      (record.answerType === 's01Text'
        ? 'objective'
        : record.answerType === 's02Image'
          ? 'subjective'
          : undefined);
    const myAnswer = kind === 'objective' ? optionAnswer(record.answer) : undefined;
    const stepScores =
      kind === 'subjective' ? verifiedSteps(record, data.markingTopicDetail) : undefined;
    const children =
      (record.subTopics ?? []).length > 1
        ? record.subTopics!.map((sub, subIndex): QuestionScore => {
            const subId = String(sub.subTopicIndex ?? subIndex);
            const block = cuts.get(id)?.get(subId);
            return {
              id: `${id}.${subId}`,
              label: String(block?.dispTopic ?? `${label}(${subIndex + 1})`),
              score: score(sub.score),
              maxScore: score(block?.subTopicScore),
              ...(kind ? { kind } : {}),
            };
          })
        : undefined;
    const regionKey = regionKeys.get(index);
    const hasAnswerRegion = regionKey !== undefined && imageOwners.get(regionKey) === index;
    if (
      questionIndex &&
      hasAnswerRegion &&
      (requestedId === undefined || requestedId === id) &&
      !questionIndex.has(id)
    ) {
      const entries = regions?.get(index) ?? [];
      questionIndex.set(
        id,
        entries.map(({ pageIndex, region, questionIndices }) => {
          const labels = questionIndices.map((i) =>
            String(records[i].dispTitle ?? records[i].topicNumber ?? i + 1).trim(),
          );
          const caption =
            labels.length > 1 ? `第${labels.join('、')}题（合并作答区域）` : `第${label}题`;
          return { pageIndex, region, caption };
        }),
      );
    }
    questions.push({
      id,
      label,
      score: score(record.score),
      maxScore: score(record.standardScore),
      ...(kind ? { kind } : {}),
      ...(myAnswer ? { myAnswer } : {}),
      ...(stepScores ? { stepScores } : {}),
      ...(hasAnswerRegion ? { providerContext: { answerImageAvailable: 'true' } } : {}),
      ...(children?.length ? { children } : {}),
    });
  });
  return {
    images,
    questions,
    ...(!questions.length ? { questionNotice: '智学网暂无逐题得分记录，可单独查看答题卡。' } : {}),
  };
}

export function zhixueQuestions(
  raw: unknown,
  subject?: Pick<SubjectScore, 'id' | 'subject'>,
  questionIndex?: ZhixueQuestionIndex,
): { questions: QuestionScore[]; questionNotice?: string; answerSheets?: AnswerSheet[] } {
  const { questions, questionNotice, images } = parseSheet(
    raw,
    subject?.id ?? '',
    subject?.subject ?? '',
    questionIndex,
  );
  return {
    questions,
    ...(questionNotice ? { questionNotice } : {}),
    ...(subject && images.length ? { answerSheets: images } : {}),
  };
}

function optionAnswer(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const text = value
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
    .trim()
    .toUpperCase();
  // The official HTML answer may wrap option letters in formatting tags.
  // Do not reinterpret text answers, images, numeric marking scores or missing answers as choices.
  if (!/^[A-H](?:[\s,，、;；]*[A-H])*$/.test(text)) return undefined;
  return [...new Set(text.replace(/[\s,，、;；]/g, ''))].sort().join('');
}
const analysisSchema = z.object({
  typeTopicAnalysis: z
    .array(
      z.object({
        topicAnalysisDTOs: z
          .array(
            z.object({
              topicNumber: topicNumber.nullish(),
              answerType: z.string().nullish(),
              answerHtml: z.string().nullish(),
              standardAnswer: z.string().nullish(),
              userAnswer: z.string().nullish(),
            }),
          )
          .max(10000),
      }),
    )
    .max(1000),
});

export function zhixueQuestionAnswers(
  questions: QuestionScore[],
  raw: unknown,
): { questions: QuestionScore[]; questionNotice?: string } {
  const analysis = parseValidated(
    analysisSchema,
    json(raw, '选择题答案'),
    '智学网选择题答案格式已变化，暂无法读取正确答案',
  );
  const answers = new Map<string, string | undefined>();
  for (const topic of analysis.typeTopicAnalysis.flatMap((group) => group.topicAnalysisDTOs)) {
    if (topic.topicNumber == null || topic.answerType !== 's01Text') continue;
    const answer = optionAnswer(topic.answerHtml) ?? optionAnswer(topic.standardAnswer);
    if (!answer) continue;
    const id = String(topic.topicNumber);
    answers.set(id, answers.has(id) && answers.get(id) !== answer ? undefined : answer);
  }
  const result = questions.map((question) => {
    const answer = question.kind === 'objective' ? answers.get(question.id) : undefined;
    return answer ? { ...question, answer } : question;
  });
  return {
    questions: result,
    ...(result.some((question) => question.kind === 'objective' && !question.answer)
      ? { questionNotice: '智学网未提供部分客观题的正确答案；已显示可用的我的答案。' }
      : {}),
  };
}

/** Raw scans only. The website draws score/stroke annotations separately. */
export function zhixueSheets(
  raw: unknown,
  subjectId: string,
  subject: string,
  version: 'legacy' | 'v25' = 'legacy',
): AnswerSheet[] {
  const data = parse(imageResponseSchema, raw, '响应');
  if (version === 'legacy' && (data.sheetImages == null || data.sheetImages === '')) return [];
  const images = parse(
    z.array(z.string().url()).max(1000),
    version === 'v25' ? data.sheetImages : json(data.sheetImages, 'sheetImages'),
    '图片列表',
  );
  return images.map((value) => {
    const url = new URL(value);
    // Match the official client's HTTP-to-HTTPS upgrade. Never send login headers to image storage.
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol !== 'https:' || url.username || url.password || url.port)
      throw new ProviderError('RESTRICTED', '智学网返回了不支持的答题卡地址');
    return { subject, subjectId, url: url.href, watermarked: false };
  });
}

/** All verified regions of this exact visible question; never substitute a parent or a partial mapping. */
export function zhixueQuestionSheets(
  raw: unknown,
  subjectId: string,
  subject: string,
  questionId: string,
): AnswerSheet[] {
  const index: ZhixueQuestionIndex = new Map();
  const { images } = parseSheet(raw, subjectId, subject, index, questionId);
  return indexedQuestionSheets(index, images, questionId);
}

export function indexedQuestionSheets(
  index: ZhixueQuestionIndex,
  images: AnswerSheet[],
  questionId: string,
): AnswerSheet[] {
  const entries = index.get(questionId);
  if (!entries?.length)
    throw new ProviderError('NOT_FOUND', '智学网暂无此题可定位的作答区域，可返回查看整页答题卡');
  return entries.map(({ pageIndex, region, caption }) => {
    const sheet = images[pageIndex];
    if (!sheet)
      throw new ProviderError('NOT_FOUND', '智学网暂无此题完整的作答区域，可返回查看整页答题卡');
    return { ...sheet, subject: `${sheet.subject} · ${caption}`, region: { ...region } };
  });
}
