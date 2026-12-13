import { z } from 'zod';
import { providerLabels } from './catalog';
import {
  ProviderError,
  type AnswerSheet,
  type AuthSession,
  type ExamBindingPreview,
  type ExamResult,
  type QuestionScore,
  type QuestionScoreSummary,
  type StudentProfile,
  type SubjectScore,
} from '../domain/models';
import type { ProviderRequestOptions, ScoreProvider } from './types';
import { requestWithTimeout, throwIfAborted, type FetchTransport } from '../services/http';
import { base64ToBytes, bytesToUtf8, numericScore, parseValidated } from './codec';

const providerId = 'zhuxuebang';
const queryHost = 'https://stuquery.wylkyj.com';
const examHost = 'https://onlinexam.wylkyj.com';
const identifier = z.union([z.string().min(1), z.number().int().safe().nonnegative()]);
const flag = z.union([z.boolean(), z.number().int()]);
const metric = z.union([z.string(), z.number().finite()]).nullish();
const envelopeSchema = z.object({
  code: z.number().int(),
  message: z.string().optional(),
  datas: z.unknown().optional(),
});
const loginSchema = z.object({ token: z.string().min(1) });
const studentId = identifier.refine(
  (value) =>
    /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0,
);
const studentSchema = z.object({
  id: studentId,
  stuName: z.string().min(1),
  schName: z.string().nullish(),
  gradeName: z.string().nullish(),
});
const profileSchema = studentSchema.extend({
  gradeNo: identifier.nullish(),
  schNo: identifier.nullish(),
  schId: identifier.nullish(),
});
const searchableExamSchema = z.object({
  examNo: identifier,
  examName: z.string().min(1),
  examPno: identifier,
});
const bindingStudentSchema = z.object({
  schName: z.string(),
  stuName: z.string().min(1),
  claName: z.string(),
  stuNo: z.string().min(1),
});
class AlreadyBoundError extends ProviderError {
  constructor() {
    super('RESTRICTED', '该考试已关联，请在考试列表查看');
  }
}
const sessionContextSchema = z.object({
  studentId: z
    .string()
    .regex(/^\d+$/)
    .refine((value) => Number.isSafeInteger(Number(value)) && Number(value) > 0),
});
const examSchema = z.object({
  examNo: identifier,
  examPno: identifier,
  examName: z.string().min(1),
  stuNo: z.string().min(1),
  examTime: z.string().nullish(),
  examType: z.string().nullish(),
  isAllowQuery: flag,
  showScore: flag.optional(),
  isGetAnswerSheet: flag.optional(),
});
// GetStuExamList 可省略这两个字段，查询详情仍须通过 CheckExamState 完整校验。
const listExamSchema = examSchema.omit({ examPno: true, isAllowQuery: true });
// 当前官方成功响应会把 pageIndex/pageSize 填为 0，不能把这些占位字段当作分页失败。
const pageSchema = z.object({
  list: z.array(listExamSchema),
  pageIndex: z.number().int().nonnegative(),
  pageSize: z.number().int().nonnegative(),
  count: z.number().int().nonnegative(),
});
const subjectSchema = z.object({
  esubNo: identifier,
  esubName: z.string().min(1),
  score: metric,
  giveScore: metric,
  rawScore: metric,
  scaleScore: z.number().int(),
  scale: z.string().nullish(),
  statType: z.number().int().optional(),
  subScore: metric,
  mergeSubInfo: z.object({ esubNo: identifier }).nullish(),
});
const scoresSchema = z.object({
  score: metric,
  rawScore: metric,
  scaleScore: z.number().int(),
  showScore: flag,
  stuSubScoreDtos: z.array(subjectSchema),
});
const sheetsSchema = z.array(
  z
    .string()
    .url()
    .refine((value) => {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        url.hostname === 'data.wylkyj.com' &&
        !url.port &&
        !url.username &&
        !url.password &&
        url.pathname.startsWith('/AnswerSheet/')
      );
    }),
);
const jwtSchema = z.object({
  ExamNo: z.string(),
  SchNo: z.string(),
  GradeNo: z.string(),
  StuNo: z.string(),
  exp: z.number().int().positive(),
});
const examStudentSchema = z.object({ isPassWord: z.boolean() });
const answersSchema = z.union([z.string(), z.array(z.string())]).nullish();
const questionSchema = z.object({
  queNo: identifier,
  queName: z.string().nullish(),
  queScore: metric,
  stuScore: metric,
  isObject: z.union([z.literal(0), z.literal(1)]),
  stuAnswer: answersSchema,
  queAnswer: answersSchema,
});
const questionsSchema = z.object({
  onlineQues: z.array(
    z.object({ queName: z.string().min(1), queScore: metric, queList: z.array(questionSchema) }),
  ),
});
type Exam = z.infer<typeof examSchema>;

function parse<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  return parseValidated(schema, value, `助学帮${label}结构不符合预期`);
}
function enabled(value: boolean | number | undefined): boolean {
  return value === true || value === 1;
}
function score(value: string | number | null | undefined): number | undefined {
  const result = typeof value === 'number' ? value : numericScore(value ?? undefined);
  return result !== undefined && result >= 0 ? result : undefined;
}
function answer(value: z.infer<typeof answersSchema>): string | undefined {
  const parts = typeof value === 'string' ? [value] : (value ?? []);
  const valid = parts.filter((item) => item.trim() && item !== '-');
  if (!valid.length) return undefined;
  // 多选选项次序不影响答案；其他类型保留原顺序。
  return valid.every((item) => /^[A-Z]$/.test(item))
    ? [...valid].sort().join('')
    : valid.join('、');
}
function questionScoreSummaries(
  subject: SubjectScore,
  questions: QuestionScore[],
): QuestionScoreSummary[] | undefined {
  const leaves = (items: QuestionScore[]): QuestionScore[] =>
    items.flatMap((item) => (item.children !== undefined ? leaves(item.children) : [item]));
  const all = leaves(questions);
  const original = subject.providerContext?.originalScore;
  const rawScore =
    original !== undefined
      ? score(original)
      : subject.providerContext?.scoreBasis === 'scaled'
        ? undefined
        : subject.score;
  const fullScore = subject.maxScore;
  if (
    rawScore === undefined ||
    fullScore === undefined ||
    !Number.isFinite(rawScore) ||
    !Number.isFinite(fullScore) ||
    rawScore < 0 ||
    fullScore <= 0 ||
    rawScore > fullScore ||
    !all.length
  )
    return undefined;
  if (
    all.some(
      (item) =>
        item.kind === undefined ||
        item.maxScore === undefined ||
        !Number.isFinite(item.maxScore) ||
        item.maxScore < 0,
    )
  )
    return undefined;
  const sumMax = (items: QuestionScore[]) => items.reduce((sum, item) => sum + item.maxScore!, 0);
  // 只用小题验证完整性，题组满分不能重复累计；容忍浮点运算误差。
  const epsilon = 0.000001;
  if (Math.abs(sumMax(all) - fullScore) > epsilon) return undefined;
  const objective = all.filter((item) => item.kind === 'objective');
  const subjective = all.filter((item) => item.kind === 'subjective');
  if (
    !subjective.length ||
    objective.some(
      (item) =>
        item.score === undefined ||
        !Number.isFinite(item.score) ||
        item.score < 0 ||
        item.score > item.maxScore!,
    )
  )
    return undefined;
  const objectiveScore = objective.reduce((sum, item) => sum + item.score!, 0);
  const subjectiveMax = sumMax(subjective);
  const inferred = rawScore - objectiveScore;
  if (inferred < -epsilon || inferred > subjectiveMax + epsilon) return undefined;
  const clean = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
  return [
    ...(objective.length
      ? [
          {
            kind: 'objective' as const,
            score: clean(objectiveScore),
            maxScore: clean(sumMax(objective)),
          },
        ]
      : []),
    {
      kind: 'subjective',
      score: clean(Math.min(subjectiveMax, Math.max(0, inferred))),
      maxScore: clean(subjectiveMax),
      inferred: true,
    },
  ];
}
function businessError(code: number, message = '', authenticating = false): ProviderError {
  if ([401, 101, 701, 702, 705].includes(code))
    return new ProviderError('SESSION_EXPIRED', '助学帮登录已失效，请重新登录');
  // -1000 同时用于权限、参数和登录错误，必须结合业务提示分类。
  if (authenticating && /验证码|安全验证|风控/.test(message))
    return new ProviderError(
      'RESTRICTED',
      '助学帮登录需要安全验证，请先在官方 App 或网页完成验证后再试',
    );
  if (/套餐|购买|付费|未开放|禁止查询|权限|验证码|安全验证|考试密码|单位未授权/.test(message))
    return new ProviderError('RESTRICTED', '助学帮暂未开放此内容，请在官方 App 确认查询权限');
  if (authenticating && /密码|账号|手机号|用户不存在/.test(message))
    return new ProviderError('INVALID_CREDENTIALS', '助学帮账号或密码不正确');
  if (code === 204 && /为空|无数据/.test(message))
    return new ProviderError('NOT_FOUND', '助学帮暂未提供此内容');
  return new ProviderError('UNKNOWN', '助学帮暂时无法完成此请求');
}

const subjectQuestionsPath = '/api/v1/subject/GetSubQueList';
class QuestionAccessError extends ProviderError {
  constructor() {
    super('RESTRICTED', '助学帮暂未开放该科目的逐题明细');
  }
}

export function createZhuxuebangProvider(
  options: { transport?: FetchTransport } = {},
): ScoreProvider {
  const transport = options.transport ?? fetch;
  const revoked = new WeakSet<AuthSession>();
  const examTokens = new Map<string, { token: string; expiresAt: number }>();
  function context(session: AuthSession) {
    if (revoked.has(session) || session.providerId !== providerId || !session.accessToken)
      throw new ProviderError('SESSION_EXPIRED', '助学帮登录状态无效');
    return parse(sessionContextSchema, session.providerContext, '会话');
  }
  // 官方网页版与小程序共用同一登录端点，通道差异只在登录后的请求语义。
  // 与七天学堂约定一致：providerContext 未标记 loginMethod 一律视为网页版（默认通道），仅小程序通道显式记录。
  function miniappChannel(session: AuthSession) {
    return session.providerContext?.loginMethod === 'miniapp';
  }
  function queryHeaders(session: AuthSession, exam?: Exam): Record<string, string> {
    const { studentId } = context(session);
    return {
      token: session.accessToken,
      stuId: studentId,
      ...(exam
        ? {
            exam_no: String(exam.examNo),
            // 与官方 H5 的 examInfo.examPno || '' 一致；"0" 会触发项目错误。
            exam_pno: Number(exam.examPno) === 0 ? '' : String(exam.examPno),
          }
        : {}),
    };
  }
  async function request(
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
    requestOptions?: ProviderRequestOptions,
    authenticating = false,
    host = queryHost,
  ): Promise<unknown> {
    try {
      const response = await requestWithTimeout(transport, host + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: requestOptions?.signal,
        credentials: 'omit',
        redirect: 'error',
      });
      if (response.status === 401)
        throw new ProviderError('SESSION_EXPIRED', '助学帮登录已失效，请重新登录');
      if (response.status === 403 && path === subjectQuestionsPath) throw new QuestionAccessError();
      if ([403, 429, 451].includes(response.status))
        throw new ProviderError('RESTRICTED', '助学帮限制了此请求，请稍后在官方 App 确认');
      if (response.status !== 200)
        throw new ProviderError('NETWORK', '助学帮服务请求失败', response.status >= 500);
      const result = parse(envelopeSchema, await response.json(), '响应');
      if (['/api/v1/exam/GetStuExamInfo', '/api/v1/exam/BindStuExam'].includes(path)) {
        if (
          result.code === -6000 &&
          result.message === '您已经关联过本场考试，在首页选择相应考试项目即可直接查询！'
        )
          throw new AlreadyBoundError();
        if (result.code === -1000 && result.message === '准考证号不存在')
          throw new ProviderError('NOT_FOUND', '准考证号不存在，请检查考试项目和考号');
        // 不透出可能包含考生身份的原始业务提示，也不将所有 -6000 误判为重复绑定。
        if (result.code !== 200 && /考号|准考证|考生|姓名|学生不存在/.test(result.message ?? ''))
          throw new ProviderError(
            'RESTRICTED',
            '未能核对本人考生信息，请检查考试项目和准考证号，或到官方平台核实',
          );
      }
      if (result.code !== 200) {
        const error = businessError(result.code, result.message, authenticating);
        if (
          path === subjectQuestionsPath &&
          error.code === 'RESTRICTED' &&
          !/验证码|安全验证|考试密码|风控/.test(result.message ?? '')
        )
          throw new QuestionAccessError();
        throw error;
      }
      return result.datas;
    } catch (error) {
      throwIfAborted(requestOptions?.signal);
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('NETWORK', '助学帮请求失败或超时', true);
    }
  }
  async function student(session: AuthSession, requestOptions?: ProviderRequestOptions) {
    const value = parse(
      profileSchema,
      await request('/api/v2/Mine/GetStudentInfo', {}, queryHeaders(session), requestOptions),
      '学生信息',
    );
    if (String(value.id) !== context(session).studentId)
      throw new ProviderError('RESTRICTED', '助学帮当前学生已变更，请重新登录');
    return value;
  }
  async function examState(
    session: AuthSession,
    examId: string,
    requestOptions?: ProviderRequestOptions,
  ): Promise<Exam> {
    const value = parse(
      examSchema,
      await request(
        '/api/v2/exam/CheckExamState',
        { examNo: examId },
        queryHeaders(session),
        requestOptions,
      ),
      '考试状态',
    );
    if (String(value.examNo) !== examId)
      throw new ProviderError('NOT_FOUND', '助学帮返回了不匹配的考试');
    if (!enabled(value.isAllowQuery))
      throw new ProviderError('RESTRICTED', '助学帮尚未开放该考试查询');
    return value;
  }
  async function searchableExams(
    session: AuthSession,
    profile: z.infer<typeof profileSchema>,
    requestOptions?: ProviderRequestOptions,
  ) {
    if (!profile.schId)
      throw new ProviderError('RESTRICTED', '学校信息不完整，请到助学帮官方平台核实');
    return parse(
      z.array(searchableExamSchema),
      await request(
        '/api/v2/exam/SearchExam',
        { schId: profile.schId },
        queryHeaders(session),
        requestOptions,
      ),
      '考试项目',
    );
  }
  async function previewBinding(
    session: AuthSession,
    examId: string,
    studentCode: string,
    requestOptions?: ProviderRequestOptions,
  ): Promise<ExamBindingPreview> {
    const code = studentCode.trim();
    if (!examId || !code) throw new ProviderError('NOT_FOUND', '请选择考试项目并填写本人准考证号');
    const profile = await student(session, requestOptions);
    const exam = (await searchableExams(session, profile, requestOptions)).find(
      (item) => String(item.examNo) === examId,
    );
    if (!exam)
      throw new ProviderError('NOT_FOUND', '该考试已不在本校可查询项目中，请刷新后重新选择');
    try {
      const value = parse(
        bindingStudentSchema,
        await request(
          '/api/v1/exam/GetStuExamInfo',
          { stuId: profile.id, examNo: exam.examNo, stuNo: code },
          queryHeaders(session),
          requestOptions,
        ),
        '考生核对',
      );
      if (value.stuNo !== code || value.stuName !== profile.stuName)
        throw new ProviderError(
          'RESTRICTED',
          '考生信息与当前绑定学生不一致，请检查准考证号或到官方平台核实',
        );
      return {
        status: 'ready',
        candidate: {
          examId,
          examName: exam.examName,
          studentId: String(profile.id),
          studentCode: code,
          displayName: value.stuName,
          schoolName: value.schName,
          className: value.claName,
        },
      };
    } catch (error) {
      if (error instanceof AlreadyBoundError) return { status: 'already-bound' };
      throw error;
    }
  }
  async function examResult(
    session: AuthSession,
    exam: Exam,
    requestOptions?: ProviderRequestOptions,
  ): Promise<ExamResult> {
    const value = parse(
      scoresSchema,
      await request(
        '/api/v2/Score/GetStuSubScores',
        { stuNo: exam.stuNo, source: miniappChannel(session) ? 1 : 2 },
        queryHeaders(session, exam),
        requestOptions,
      ),
      '成绩',
    );
    const visible = enabled(value.showScore);
    // 官方将赋分行（原科目 ID + v）与原分行分开返回；入口和后续接口使用原科目。
    const assigned = new Map<string, z.infer<typeof subjectSchema>>();
    for (const item of value.stuSubScoreDtos) {
      if (item.statType !== 1 || item.scaleScore !== 1 || !String(item.esubNo).endsWith('v'))
        continue;
      const originalId = String(item.esubNo).slice(0, -1);
      const name = item.esubName.replace(/\s*[（(]赋分[）)]$/, '');
      if (
        value.stuSubScoreDtos.some(
          (original) =>
            String(original.esubNo) === originalId &&
            original.esubName === name &&
            original.scaleScore === 0,
        )
      )
        assigned.set(originalId, item);
    }
    const mergedIds = new Set([...assigned.values()].map((item) => String(item.esubNo)));
    return {
      examId: String(exam.examNo),
      examName: exam.examName,
      totalScore: visible ? score(value.score) : undefined,
      originalTotalScore: visible && value.scaleScore === 1 ? score(value.rawScore) : undefined,
      subjects: value.stuSubScoreDtos
        .filter((item) => !mergedIds.has(String(item.esubNo)))
        .map((item) => {
          const scaled = assigned.get(String(item.esubNo));
          const displayed = scaled ?? item;
          // 缺少原科目行的独立赋分行，score 也是赋分，不能当原始分。
          const originalScore = score(
            !scaled && item.statType === 1 && item.scaleScore === 1 ? item.rawScore : item.score,
          );
          const scaledScore = score(displayed.giveScore);
          return {
            id: String(item.esubNo),
            subject: item.esubName,
            score: visible
              ? score(displayed.scaleScore === 1 ? displayed.giveScore : displayed.score)
              : undefined,
            maxScore: score(item.subScore),
            grade:
              [1, 2].includes(displayed.scaleScore) && displayed.scale && displayed.scale !== '-'
                ? displayed.scale
                : undefined,
            providerContext: {
              ...(displayed.scaleScore === 1 ? { scoreBasis: 'scaled' } : {}),
              ...(visible && (scaled || item.scaleScore === 1) && originalScore !== undefined
                ? {
                    originalScore: String(originalScore),
                    ...(scaledScore !== undefined ? { scaledScore: String(scaledScore) } : {}),
                  }
                : {}),
              ...(item.statType === 5 && item.mergeSubInfo
                ? { answerSheetSubjectId: String(item.mergeSubInfo.esubNo) }
                : {}),
            },
          };
        }),
    };
  }
  async function subjectsFor(
    session: AuthSession,
    exam: Exam,
    cachedResult?: ExamResult,
    requestOptions?: ProviderRequestOptions,
  ) {
    if (cachedResult && cachedResult.examId !== String(exam.examNo))
      throw new ProviderError('NOT_FOUND', '助学帮成绩缓存与考试不匹配');
    return (cachedResult ?? (await examResult(session, exam, requestOptions))).subjects;
  }
  function examTokenKey(session: AuthSession, exam: Exam) {
    return `${session.accessToken}:${context(session).studentId}:${exam.examNo}:${exam.stuNo}`;
  }
  async function examLoginRequest(
    path: string,
    body: unknown,
    headers: Record<string, string>,
    requestOptions?: ProviderRequestOptions,
  ) {
    try {
      return await request(path, body, headers, requestOptions, false, examHost);
    } catch (error) {
      // 新考试会话本身被拒绝时，不让账号层误重登成绩查询账号。
      if (error instanceof ProviderError && error.code === 'SESSION_EXPIRED')
        throw new ProviderError('RESTRICTED', '助学帮考试登录不可用，请在官方 App 确认');
      throw error;
    }
  }
  async function onlineToken(
    session: AuthSession,
    exam: Exam,
    requestOptions?: ProviderRequestOptions,
  ) {
    const key = examTokenKey(session, exam);
    const cached = examTokens.get(key);
    if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token;
    examTokens.delete(key);
    const profile = await student(session, requestOptions);
    if (!profile.gradeNo || !profile.schNo)
      throw new ProviderError('RESTRICTED', '助学帮的学校信息不完整，请在官方 App 确认');
    const params = {
      examNo: String(exam.examNo),
      gradeNo: String(profile.gradeNo),
      schNo: String(profile.schNo),
      stuNo: exam.stuNo,
      platform: 0,
      deviceId: 'MagicMirror',
    };
    const token = parse(
      z.string().regex(/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
      await examLoginRequest('/api/v1/student/StuLogin', params, {}, requestOptions),
      '考试登录',
    );
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    let claims: z.infer<typeof jwtSchema>;
    try {
      claims = parse(
        jwtSchema,
        JSON.parse(
          bytesToUtf8(base64ToBytes(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '='))),
        ),
        '考试会话',
      );
    } catch {
      throw new ProviderError('UNKNOWN', '助学帮考试会话结构不符合预期');
    }
    if (
      claims.ExamNo !== params.examNo ||
      claims.StuNo !== params.stuNo ||
      claims.SchNo !== params.schNo ||
      claims.GradeNo !== params.gradeNo ||
      claims.exp * 1000 <= Date.now() + 30_000
    )
      throw new ProviderError('RESTRICTED', '助学帮返回了无效或不匹配的考试会话');
    const info = parse(
      examStudentSchema,
      await examLoginRequest(
        '/api/v1/student/GetStudetInfo',
        {
          examNo: params.examNo,
          gradeNo: params.gradeNo,
          schNo: params.schNo,
          stuNo: params.stuNo,
        },
        { token },
        requestOptions,
      ),
      '考试学生信息',
    );
    if (info.isPassWord)
      throw new ProviderError('RESTRICTED', '该考试需要官方考试密码，请在助学帮 App 查看');
    context(session);
    if (examTokens.size >= 32) examTokens.delete(examTokens.keys().next().value!);
    examTokens.set(key, { token, expiresAt: claims.exp * 1000 });
    return token;
  }
  async function questions(
    session: AuthSession,
    exam: Exam,
    subjectId: string,
    requestOptions?: ProviderRequestOptions,
  ): Promise<QuestionScore[] | undefined> {
    const key = examTokenKey(session, exam);
    // 考试 Token 失效只重新换取一次，不使成绩查询 Token 失效。
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await onlineToken(session, exam, requestOptions);
      try {
        const value = parse(
          questionsSchema,
          await request(
            subjectQuestionsPath,
            { examNo: String(exam.examNo), esubNo: subjectId, stuNo: exam.stuNo },
            { token },
            requestOptions,
            false,
            examHost,
          ),
          '逐题明细',
        );
        return value.onlineQues.map((group, groupIndex) => ({
          id: `group-${groupIndex}`,
          label: group.queName,
          maxScore: score(group.queScore),
          children: group.queList.map((item, index) => ({
            id: `${groupIndex}-${item.queNo}-${index}`,
            label: item.queName || String(item.queNo),
            maxScore: score(item.queScore),
            score: score(item.stuScore),
            kind: item.isObject === 1 ? ('objective' as const) : ('subjective' as const),
            myAnswer: item.isObject === 1 ? answer(item.stuAnswer) : undefined,
            answer: item.isObject === 1 ? answer(item.queAnswer) : undefined,
          })),
        }));
      } catch (error) {
        throwIfAborted(requestOptions?.signal);
        if (error instanceof QuestionAccessError) return undefined;
        if (!(error instanceof ProviderError) || error.code !== 'SESSION_EXPIRED') throw error;
        examTokens.delete(key);
        if (attempt === 1)
          throw new ProviderError('RESTRICTED', '助学帮考试会话不可用，请在官方 App 确认');
      }
    }
    return [];
  }
  return {
    metadata: {
      id: providerId,
      ...providerLabels[providerId],
      officialDomain: queryHost,
      description: '支持网页版登录与小程序登录；直连助学帮官方服务，查询本人已绑定考试。',
    },
    capabilities: {
      profile: true,
      exams: true,
      results: true,
      ranking: false,
      subjectDetails: true,
      questionScores: true,
      answerSheets: true,
    },
    passwordLoginMethods: [
      { id: 'web', label: '网页版登录' },
      { id: 'miniapp', label: '小程序登录' },
    ],
    async getSearchableExams(session, requestOptions) {
      return (
        await searchableExams(session, await student(session, requestOptions), requestOptions)
      ).map((item) => ({ id: String(item.examNo), name: item.examName }));
    },
    previewExamBinding: previewBinding,
    async bindExam(session, candidate, requestOptions) {
      if (candidate.studentId !== context(session).studentId)
        throw new ProviderError('RESTRICTED', '当前学生已变更，请重新核对考生信息');
      const current = await previewBinding(
        session,
        candidate.examId,
        candidate.studentCode,
        requestOptions,
      );
      if (current.status === 'already-bound') return current;
      if (
        Object.keys(current.candidate).some(
          (key) =>
            current.candidate[key as keyof typeof current.candidate] !==
            candidate[key as keyof typeof candidate],
        )
      )
        throw new ProviderError('RESTRICTED', '考生或考试信息已变化，请重新核对后确认');
      throwIfAborted(requestOptions?.signal);
      // 提交前再次核对；一旦提交，失效也不得让 withAccount 自动重放写请求。
      try {
        await request(
          '/api/v1/exam/BindStuExam',
          {
            stuId: Number(candidate.studentId),
            examNo:
              /^\d+$/.test(candidate.examId) && Number.isSafeInteger(Number(candidate.examId))
                ? Number(candidate.examId)
                : candidate.examId,
            stuNo: candidate.studentCode,
          },
          queryHeaders(session),
          requestOptions,
        );
        return { status: 'bound' };
      } catch (error) {
        if (error instanceof AlreadyBoundError) return { status: 'already-bound' };
        if (error instanceof ProviderError && error.code === 'SESSION_EXPIRED')
          throw new ProviderError('RESTRICTED', '登录状态已失效，绑定未自动重试；请重新登录并核对');
        if (error instanceof ProviderError && ['RESTRICTED', 'NOT_FOUND'].includes(error.code))
          throw error;
        throw new ProviderError(
          'NETWORK',
          '绑定结果尚未确认，请先刷新考试列表核实；请求不会自动重试',
        );
      }
    },
    async authenticate(account, password) {
      return this.authenticateWithMethod!(account, password, 'web');
    },
    async authenticateWithMethod(account, password, method) {
      if (method !== 'web' && method !== 'miniapp')
        throw new ProviderError('UNSUPPORTED', '不支持该登录方式');
      if (!account.trim() || !password)
        throw new ProviderError('INVALID_CREDENTIALS', '请输入助学帮手机号和密码');
      const login = parse(
        loginSchema,
        await request(
          '/api/v1/auth/LoginByPassword',
          { mobile: account.trim(), password },
          {},
          undefined,
          true,
        ),
        '登录',
      );
      const headers = { token: login.token };
      const students = parse(
        z.array(studentSchema),
        await request('/api/v1/Mine/GetStudentList', {}, headers),
        '学生列表',
      );
      if (!students.length) throw new ProviderError('RESTRICTED', '请先在助学帮官方 App 绑定学生');
      if (students.length !== 1)
        throw new ProviderError(
          'RESTRICTED',
          '助学帮多学生账号暂不支持，请使用仅绑定一个学生的账号',
        );
      const selected = students[0];
      const session: AuthSession = {
        providerId,
        accountId: account.trim(),
        accessToken: login.token,
        providerContext: {
          ...(method === 'miniapp' ? { loginMethod: 'miniapp' } : {}),
          studentId: String(selected.id),
        },
      };
      await student(session);
      return session;
    },
    async getProfile(session, requestOptions): Promise<StudentProfile> {
      const value = await student(session, requestOptions);
      return {
        id: String(value.id),
        displayName: value.stuName,
        schoolName: value.schName ?? undefined,
        grade: value.gradeName ?? undefined,
      };
    },
    async getExamList(session, page, requestOptions) {
      const offset = page?.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0)
        throw new ProviderError('UNKNOWN', '助学帮分页参数无效');
      const pageSize = 20;
      const pageIndex = Math.floor(offset / pageSize) + 1;
      const value = parse(
        pageSchema,
        await request(
          '/api/v2/exam/GetStuExamList',
          { pageIndex, pageSize, stuId: Number(context(session).studentId) },
          queryHeaders(session),
          requestOptions,
        ),
        '考试列表',
      );
      if (
        (value.pageIndex !== 0 && value.pageIndex !== pageIndex) ||
        (value.pageSize !== 0 && value.pageSize !== pageSize)
      )
        throw new ProviderError('UNKNOWN', '助学帮返回了不匹配的分页');
      if (offset >= value.count) return [];
      // 列表 isAllowQuery=false 可能是占位值；官方打开报告时以 CheckExamState 为准。
      const items = value.list.slice(offset % pageSize).map((item) => ({
        id: String(item.examNo),
        name: item.examName,
        date: item.examTime?.replace(/^(\d{4}-\d{2}-\d{2})[ T]\d{2}:\d{2}:\d{2}$/, '$1'),
        category: item.examType || undefined,
      }));
      return items.length && offset + items.length === value.count
        ? Object.assign(items, { hasNextPage: false })
        : items;
    },
    async getExamResult(session, examId, requestOptions) {
      return examResult(session, await examState(session, examId, requestOptions), requestOptions);
    },
    async getSubjectDetail(session, examId, subjectId, cachedResult, requestOptions) {
      const exam = await examState(session, examId, requestOptions);
      const subject = (await subjectsFor(session, exam, cachedResult, requestOptions)).find(
        (item) => item.id === subjectId,
      );
      if (!subject) throw new ProviderError('NOT_FOUND', '助学帮未提供该科目');
      const subjectQuestions = await questions(
        session,
        exam,
        subject.providerContext?.answerSheetSubjectId ?? subjectId,
        requestOptions,
      );
      return {
        subjectId,
        subject: subject.subject,
        score: subject.score,
        maxScore: subject.maxScore,
        grade: subject.grade,
        providerContext: subject.providerContext,
        questions: subjectQuestions,
        questionNotice: subjectQuestions
          ? undefined
          : '助学帮暂未开放此科目的逐题明细，请在官方 App 确认查询权限。',
        questionScoreSummaries: subjectQuestions
          ? questionScoreSummaries(subject, subjectQuestions)
          : undefined,
      };
    },
    async getAnswerSheets(
      session,
      examId,
      subjectId,
      cachedResult,
      requestOptions,
    ): Promise<AnswerSheet[]> {
      const exam = await examState(session, examId, requestOptions);
      if (!enabled(exam.isGetAnswerSheet))
        throw new ProviderError('RESTRICTED', '助学帮尚未开放该考试答题卡');
      const subjects = await subjectsFor(session, exam, cachedResult, requestOptions);
      const subject = subjects.find((item) => item.id === subjectId);
      if (!subject) throw new ProviderError('NOT_FOUND', '助学帮未提供该科目');
      const esubNo = subject.providerContext?.answerSheetSubjectId ?? subject.id;
      const urls = parse(
        sheetsSchema,
        await request(
          '/api/v1/Score/GetStuAnswersheet',
          { stuNo: exam.stuNo, esubNo },
          queryHeaders(session, exam),
          requestOptions,
        ),
        '答题卡',
      );
      return urls.map((url) => ({
        subject: subject.subject,
        subjectId: subject.id,
        url,
        watermarked: false,
      }));
    },
    async logout(session) {
      revoked.add(session);
      for (const key of examTokens.keys())
        if (key.startsWith(`${session.accessToken}:`)) examTokens.delete(key);
      // 本地账号层删除 SecureStore 会话；auth/LogOff 是注销账号，不能调用。
    },
  };
}

export const zhuxuebangProvider = createZhuxuebangProvider();
