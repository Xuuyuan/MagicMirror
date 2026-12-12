import * as Crypto from 'expo-crypto';
import { z } from 'zod';
import { providerLabels } from './catalog';
import {
  ProviderError,
  type AnswerSheet,
  type AuthSession,
  type ExamResult,
  type SheetArchiveState,
  type SubjectDetail,
  type SubjectScore,
} from '../domain/models';
import { debugModeEnabled, diagnosticEndpoint, recordDiagnostic } from '../services/diagnostics';
import { isLoginRequiredError } from '../services/errors';
import { requestWithTimeout, throwIfAborted, type FetchTransport } from '../services/http';
import { createSharedRead } from '../services/shared-read';
import {
  base64ToBytes,
  bytesToBase64,
  bytesToUtf8,
  numericScore,
  parseValidated,
  utf8ToBytes,
} from './codec';
import { zhixueLoginScript } from './zhixue-login';
import {
  indexedQuestionSheets,
  zhixueQuestionAnswers,
  zhixueQuestionSheets,
  zhixueQuestions,
  zhixueSheets,
  type ZhixueQuestionIndex,
} from './zhixue-checksheet';
import { zhixueReportSections } from './zhixue-report';
import {
  examReportModules,
  resolveReportPlan,
  parseReportPlan,
  paperReportPlan,
  readReportConfig,
  readControls,
  v25Controls,
  v25Sections,
  v25QuestionReport,
  v25ObjectAnswers,
  normalizeV25Sheet,
  type ZhixueReportPlan,
} from './zhixue-v25';
import type { ProviderRequestOptions, ScoreProvider } from './types';

class StudentChangedError extends ProviderError {}

const id = 'zhixue';
const www = 'https://www.zhixue.com';
const hosts = [www, 'https://ali-bg.zhixue.com'] as const;
const identifier = z.string().min(1).max(256);
const envelopeSchema = z.object({ errorCode: z.number().int(), result: z.unknown().optional() });
const userSchema = z.object({
  userId: identifier,
  curChildId: identifier,
  userType: z.enum(['PARENT', 'STUDENT']),
});
const studentSchema = z.object({
  id: identifier,
  name: z.string().trim().min(1).max(128),
  schoolName: z.string().max(256).optional(),
});
const loginSchema = z
  .object({
    token: z.string().min(1).max(16384),
    student: studentSchema,
    userType: z.enum(['PARENT', 'STUDENT']).default('PARENT'),
    accountId: identifier.optional(),
  })
  .refine((value) => value.userType !== 'STUDENT' || !!value.accountId);
const contextSchema = z.object({
  studentId: identifier,
  studentName: z.string().min(1),
  schoolName: z.string().optional(),
  host: z.string(),
  userType: z.enum(['PARENT', 'STUDENT']).default('PARENT'),
});
const milliseconds = z
  .string()
  .regex(/^\d{10,16}$/)
  .refine((value) => Number.isSafeInteger(Number(value)));
const yearSchema = z
  .object({ code: identifier, name: z.string(), beginTime: milliseconds, endTime: milliseconds })
  .refine((value) => Number(value.beginTime) < Number(value.endTime));
const yearsSchema = z.array(yearSchema).max(100);
const examSchema = z.object({
  examId: identifier,
  examName: z.string().min(1),
  examCreateDateTime: z
    .number()
    .finite()
    .nonnegative()
    .max(8640000000000000 - 8 * 3600000)
    .optional(),
  examType: z.string().optional(),
});
const pageSchema = z.object({
  examList: z.array(examSchema),
  hasNextPage: z.boolean(),
  pagination: z.object({
    pageIndex: z.number().int().positive(),
    actualPosition: z.number().int().nonnegative(),
  }),
});
const metric = z.union([z.number().finite(), z.string()]).nullish();
const scoreSchema = z.object({
  userScore: metric,
  preAssignScore: metric,
  standardScore: metric,
  assignStandardScore: metric,
  hasAssignScore: z.boolean().optional(),
  userLevel: z.string().nullish(),
  setLevel: z.boolean().optional(),
  tScore: metric,
});
const subjectSchema = scoreSchema.extend({
  paperId: identifier,
  subjectName: z.string().min(1),
  subjectCode: z.string().optional(),
  showDownloadOriginalPaper: z.boolean().optional(),
  showKnowledge: z.boolean().optional(),
});
const resultSchema = z.object({
  title: z.string().optional(),
  paperList: z.array(subjectSchema),
  totalScore: scoreSchema.extend({ examName: z.string().optional() }).nullish(),
  absentPaperList: z.array(subjectSchema).optional(),
});
const examContextSchema = z.object({
  v: z.literal(1),
  examId: identifier,
  studentId: identifier,
  start: milliseconds,
  end: milliseconds,
});
const archiveRestorePermissionSchema = z.object({ canRestore: z.boolean().optional() }).nullish();
const archiveRestoreStatusSchema = z
  .object({
    restoring: z.boolean().optional(),
    remainingSeconds: z
      .number()
      .finite()
      .nonnegative()
      .max(86400 * 365)
      .optional(),
  })
  .nullish();
type Year = z.infer<typeof yearSchema>;
type Cursor = { pageIndex: number; actualPosition: number; ended?: boolean };
type ExamRoute = () => Promise<string>;

interface QuestionSource {
  owner: string;
  examId: string;
  subjectId: string;
  reportId?: string;
  host?: string;
  expiresAt: number;
  pages: number;
  index: ZhixueQuestionIndex;
  fingerprint: Promise<string | undefined>;
}

const templateSchema = z.object({
  showSingleTopicScore: z.literal(true),
  examType: z.string().optional(),
  sheetDatas: z.string(),
  cutBlockDetail: z.string().nullish(),
  showSingleCorrectTag: z.boolean().optional(),
  answerSheetLocation: z.string().optional(),
});

// 不保留原始答题记录。只复用相同模板及选题记录，图像和开放状态仍取本次响应。
async function questionFingerprint(raw: unknown, modern: boolean) {
  const parsed = templateSchema.safeParse(raw);
  if (!parsed.success || parsed.data.examType === 'homework_no_scoring') return;
  const { sheetDatas, cutBlockDetail, showSingleCorrectTag } = parsed.data;
  if (modern && showSingleCorrectTag === undefined) return;
  try {
    return await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      `${sheetDatas.length}:${sheetDatas}${cutBlockDetail ?? ''}`,
    );
  } catch {
    return undefined;
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  return parseValidated(schema, value, `智学网${label}格式已变化，请稍后重试`);
}
export function zhixueOfficialHost(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError('RESTRICTED', '智学网路由地址无效');
  }
  if (
    !hosts.includes(url.origin as (typeof hosts)[number]) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['', '/'].includes(url.pathname)
  ) {
    throw new ProviderError('RESTRICTED', '智学网返回了未支持的官方路由');
  }
  return url.origin;
}
function number(value: z.infer<typeof metric>): number | undefined {
  if (typeof value === 'number') return value >= 0 ? value : undefined;
  return numericScore(value ?? undefined);
}
function maxScore(value: z.infer<typeof scoreSchema>): number | undefined {
  return number(value.hasAssignScore ? value.assignStandardScore : value.standardScore);
}
function expiresAt(token: string): number | undefined {
  try {
    const claims = z
      .object({
        exp: z
          .number()
          .int()
          .positive()
          .max(Number.MAX_SAFE_INTEGER / 1000),
      })
      .safeParse(
        JSON.parse(
          bytesToUtf8(base64ToBytes(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))),
        ),
      );
    return claims.success ? claims.data.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}
export function createZhixueProvider(transport: FetchTransport = fetch): ScoreProvider {
  let clockOffset = 0;
  // Only pagination control state, never exam/report content. Bounded in memory.
  const cursors = new Map<string, Map<number, Cursor>>();
  const revoked = new WeakSet<AuthSession>();
  const homeChecks = createSharedRead<void>();
  const yearReads = createSharedRead<Year[]>();
  const yearCache = new Map<string, { values: Year[]; expiresAt: number }>();
  const questionSources = new WeakMap<SubjectDetail, QuestionSource>();
  async function request(
    host: string,
    path: string,
    token: string,
    params: Record<string, string | number> = {},
    options?: ProviderRequestOptions,
    retried = false,
    form?: Record<string, string>,
    replayable = true,
  ): Promise<unknown> {
    const origin = zhixueOfficialHost(host);
    const modern = path.startsWith('/api-parentReport/');
    // The official report client sends fileCommon writes as form-encoded POST
    // with the token in the body; reads stay GET with the token in the query.
    const query = form || !modern ? params : { ...params, token };
    const queryString = new URLSearchParams(
      Object.entries(query).map(([key, value]) => [key, String(value)]),
    ).toString();
    const guid = Crypto.randomUUID();
    const timestamp = String(Date.now() - clockOffset);
    // Public signing convention in the official report client, not a user secret.
    const signature = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.MD5,
      guid + timestamp + 'iflytek!@#123student',
    );
    let response: Response;
    try {
      response = await requestWithTimeout(
        transport,
        `${origin}${path}${queryString ? `?${queryString}` : ''}`,
        {
          method: form ? 'POST' : undefined,
          credentials: 'omit',
          redirect: 'error',
          signal: options?.signal,
          ...(form ? { body: new URLSearchParams({ ...form, token }).toString() } : {}),
          headers: {
            ...(modern ? { sucUserToken: token } : { XToken: token, token }),
            ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
            authbizcode: '0001',
            authguid: guid,
            authtimestamp: timestamp,
            authtoken: signature,
            Referer: modern
              ? `${www}/parentapp/htmExamReport/index.html`
              : `${www}/activitystudy/web-report/index.html`,
            Origin: www,
            'User-Agent': 'Mozilla/5.0',
          },
        },
        15000,
      );
    } catch {
      throwIfAborted(options?.signal);
      throw new ProviderError('NETWORK', '智学网连接失败，请检查网络后重试', true);
    }
    if (response.status === 401)
      throw new ProviderError('SESSION_EXPIRED', '智学网登录已失效，请重新官方网页登录');
    if (response.status === 403)
      throw new ProviderError('RESTRICTED', '智学网暂不允许访问，请前往官方页面确认');
    if (response.status === 404 && path === '/api-parentReport/report/common/getModules')
      throw new ProviderError('UNSUPPORTED', '智学网未提供新版模块配置');
    if (!response.ok) throw new ProviderError('NETWORK', '智学网服务暂时不可用，请稍后重试', true);
    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      throw new ProviderError('UNKNOWN', '智学网返回了无法识别的响应');
    }
    const routed = z
      .object({ code: z.number().int(), data: z.unknown().optional() })
      .safeParse(raw);
    if (routed.success) {
      if (routed.data.code !== 200) throw new ProviderError('UNKNOWN', '智学网路由查询失败');
      return routed.data.data;
    }
    const body = parse(envelopeSchema, raw, '响应');
    if (body.errorCode !== 0 && debugModeEnabled())
      recordDiagnostic({
        at: new Date().toISOString(),
        endpoint: diagnosticEndpoint(origin + path),
        source: 'provider',
        outcome: 'business-error',
        code: body.errorCode,
      });
    if (body.errorCode === 3001)
      throw new ProviderError('SESSION_EXPIRED', '智学网登录已失效，请重新官方网页登录');
    if (body.errorCode === 1111) throw new ProviderError('RESTRICTED', '智学网暂未开放此报告');
    if (body.errorCode === 9801) {
      const calibration = z
        .array(z.object({ systime: z.union([z.string().regex(/^\d+$/), z.number().finite()]) }))
        .nonempty()
        .safeParse(body.result);
      if (
        !retried &&
        replayable &&
        calibration.success &&
        Math.abs(Date.now() - Number(calibration.data[0].systime)) <= 86400000
      ) {
        clockOffset = Date.now() - Number(calibration.data[0].systime);
        return request(host, path, token, params, options, true, form);
      }
      throw new ProviderError('UNKNOWN', '智学网时间校准失败，请检查设备时间');
    }
    if (body.errorCode === 40217) throw new ProviderError('NOT_FOUND', '智学网尚未提供此内容');
    if (path === '/zhixuebao/report/checksheet/') {
      if (body.errorCode === 40219)
        throw new ProviderError('RESTRICTED', '学校尚未开放本场考试的答题卡');
      if (body.errorCode === 40216)
        throw new ProviderError('RESTRICTED', '智学网答题卡存储空间不足，暂不可查看');
      if ([40218, 40220, -1].includes(body.errorCode))
        throw new ProviderError('NOT_FOUND', '智学网暂无本场考试的答题卡');
    }
    if (body.errorCode !== 0)
      throw new ProviderError('UNKNOWN', `智学网请求未完成（${body.errorCode}）`);
    return body.result;
  }
  function modernRequest(session: AuthSession, options?: ProviderRequestOptions) {
    return (path: string, params: Record<string, string | number>) =>
      request(
        'https://ali-bg.zhixue.com',
        '/api-parentReport/report/' + path,
        session.accessToken,
        params,
        options,
      );
  }
  function subjectPlan(subject: SubjectScore): ZhixueReportPlan | undefined {
    const raw = subject.providerContext?.reportPlan;
    if (!raw) return undefined;
    try {
      return parseReportPlan(JSON.parse(raw));
    } catch {
      throw new ProviderError('UNKNOWN', '报告上下文已变化，请刷新考试详情');
    }
  }
  function context(session: AuthSession) {
    if (
      session.providerId !== id ||
      revoked.has(session) ||
      (session.expiresAt !== undefined && session.expiresAt <= Date.now())
    )
      throw new ProviderError('SESSION_EXPIRED', '请重新使用智学网官方网页登录');
    const data = parse(contextSchema, session.providerContext, '会话');
    zhixueOfficialHost(data.host);
    return data;
  }
  async function verify(session: AuthSession, options?: ProviderRequestOptions) {
    const data = context(session);
    const user = parse(
      userSchema,
      await request(
        data.host,
        '/zhixuebao/base/common/getUserInfo',
        session.accessToken,
        {},
        options,
      ),
      '用户',
    );
    if (
      user.userId !== session.accountId ||
      user.curChildId !== data.studentId ||
      user.userType !== data.userType
    )
      throw new StudentChangedError(
        'RESTRICTED',
        '智学网当前账号或学生已变化，请重新官方网页登录原学生',
      );
    return data;
  }
  function homeKey(session: AuthSession) {
    const data = session.providerContext;
    return JSON.stringify([
      session.accountId,
      session.accessToken,
      data?.studentId,
      data?.userType ?? 'PARENT',
      data?.host,
    ]);
  }
  // 只合并首页资料和学年查询同时进行的核验。读取考试内容前后仍各自向平台确认身份。
  async function verifyHome(session: AuthSession, options?: ProviderRequestOptions) {
    const data = context(session);
    await homeChecks.run(homeKey(session), options?.signal, async (signal) => {
      await verify(session, { signal });
    });
    return data;
  }
  async function years(
    session: AuthSession,
    options?: ProviderRequestOptions,
    page?: { academicYear?: string },
  ) {
    const data = context(session);
    const key = homeKey(session);
    const cached = yearCache.get(key);
    if (
      page &&
      cached &&
      cached.expiresAt > Date.now() &&
      (!page.academicYear || cached.values.some((year) => year.code === page.academicYear))
    )
      return cached.values;
    return yearReads.run(key, options?.signal, async (signal) => {
      const values = parse(
        yearsSchema,
        await request(
          data.host,
          '/zhixuebao/base/common/academicYear',
          session.accessToken,
          {},
          { signal },
        ),
        '学年',
      );
      throwIfAborted(signal);
      yearCache.delete(key);
      if (yearCache.size >= 8) yearCache.delete(yearCache.keys().next().value!);
      yearCache.set(key, { values, expiresAt: Date.now() + 60_000 });
      return values;
    });
  }
  function currentYear(values: Year[]) {
    return (
      values.find(
        (year) => Number(year.beginTime) <= Date.now() && Date.now() <= Number(year.endTime),
      ) ?? values[0]
    );
  }
  function decodeExam(examId: string, studentId: string) {
    let decoded: unknown;
    try {
      if (!examId.startsWith('zx1.') || examId.length > 4096) throw new Error();
      decoded = JSON.parse(
        bytesToUtf8(base64ToBytes(examId.slice(4).replace(/-/g, '+').replace(/_/g, '/'))),
      );
    } catch {
      throw new ProviderError('NOT_FOUND', '考试标识无效，请重新打开考试列表');
    }
    const exam = parse(examContextSchema, decoded, '考试上下文');
    if (exam.studentId !== studentId)
      throw new ProviderError('RESTRICTED', '此考试属于另一个学生，请返回考试列表');
    return exam;
  }
  async function examHost(session: AuthSession, examId: string, options?: ProviderRequestOptions) {
    const route = parse(
      z.object({ host: z.string() }),
      await request(
        www,
        '/routingconfig/zxbRoutingConfig/getHostByBusinessId',
        session.accessToken,
        { businessType: 'exam', businessId: examId },
        options,
      ),
      '考试路由',
    );
    return zhixueOfficialHost(route.host);
  }
  async function loadReportMain(
    session: AuthSession,
    exam: z.infer<typeof examContextSchema>,
    options?: ProviderRequestOptions,
    route?: ExamRoute,
  ) {
    const modern = modernRequest(session, options);
    // 新版模块使用固定官方域名；其余请求仍须等考试路由通过白名单校验。
    const [host, modules] = await readReportConfig(
      route?.() ?? examHost(session, exam.examId, options),
      examReportModules(modern, exam.examId),
      options?.signal,
    );
    const plan = await resolveReportPlan(
      modern,
      (path, params) => request(host, path, session.accessToken, params, options),
      exam.examId,
      modules,
    );
    const main = parse(
      resultSchema,
      plan.version === 'v25'
        ? await modern('exam/getReportMain', { examId: exam.examId })
        : await request(
            host,
            '/zhixuebao/report/exam/getReportMain',
            session.accessToken,
            { examId: exam.examId },
            options,
          ),
      '主报告',
    );
    if (plan.version === 'v25') main.paperList.forEach((p) => parse(v25Controls, p, '科目权限'));
    return { host, plan, main };
  }
  function reportVisibility(plan: ZhixueReportPlan) {
    const legacy = plan.version === 'legacy';
    const hasMain = plan.modules.includes('completeReportMain_v2025');
    return {
      canScore: legacy || (hasMain && plan.permissions.showScoreFlag),
      canLevel: legacy || (hasMain && plan.permissions.showLevelFlag),
    };
  }
  function reportSubject(
    paper: z.infer<typeof subjectSchema>,
    plan: ZhixueReportPlan,
    { canScore, canLevel } = reportVisibility(plan),
  ): SubjectScore {
    const originalScore = number(paper.preAssignScore);
    const score = number(paper.userScore);
    const hasAssignScore =
      paper.hasAssignScore && originalScore !== undefined && score !== undefined;
    return {
      id: paper.paperId,
      subject: paper.subjectName,
      score: canScore ? score : undefined,
      maxScore: maxScore(paper),
      grade: canLevel ? paper.userLevel || undefined : undefined,
      ...(plan.version === 'v25' || paper.subjectCode || hasAssignScore
        ? {
            providerContext: {
              ...(plan.version === 'v25'
                ? {
                    reportPlan: JSON.stringify(plan),
                    hasStandardTrend: String(number(paper.tScore) !== undefined),
                    setLevel: String(paper.setLevel),
                    showDownloadOriginalPaper: String(paper.showDownloadOriginalPaper),
                    showKnowledge: String(paper.showKnowledge),
                  }
                : {}),
              ...(paper.subjectCode ? { subjectCode: paper.subjectCode } : {}),
              ...(canScore && hasAssignScore
                ? { originalScore: String(originalScore), scaledScore: String(score) }
                : {}),
            },
          }
        : {}),
    };
  }
  async function verifyArchiveSubject(
    session: AuthSession,
    examId: string,
    subjectId: string,
    options?: ProviderRequestOptions,
  ) {
    const data = await verify(session, options);
    const exam = decodeExam(examId, data.studentId);
    const { plan, main } = await loadReportMain(session, exam, options);
    await verify(session, options);
    const matches = (paper: { paperId: string }) => paper.paperId === subjectId;
    if (
      !main.paperList.some(matches) &&
      !(plan.version === 'v25' && main.absentPaperList?.some(matches))
    )
      throw new ProviderError('NOT_FOUND', '智学网未提供该科目');
  }
  async function sheetSubject(
    session: AuthSession,
    examId: string,
    subjectId: string,
    cachedResult?: ExamResult,
    options?: ProviderRequestOptions,
  ) {
    const data = await verify(session, options);
    const exam = decodeExam(examId, data.studentId);
    let routedHost: Promise<string> | undefined;
    const route = () => (routedHost ??= examHost(session, exam.examId, options));
    if (cachedResult?.examId === examId) {
      const subject = cachedResult.subjects.find((item) => item.id === subjectId);
      if (!subject || subject.status === 'absent')
        throw new ProviderError('NOT_FOUND', '智学网未提供该科目');
      return { exam, subject, route };
    }
    const { plan, main } = await loadReportMain(session, exam, options, route);
    await verify(session, options);
    throwIfAborted(options?.signal);
    const paper = main.paperList.find((item) => item.paperId === subjectId);
    if (!paper) throw new ProviderError('NOT_FOUND', '智学网未提供该科目');
    return { exam, subject: reportSubject(paper, plan), route };
  }
  async function checksheet(
    session: AuthSession,
    exam: z.infer<typeof examContextSchema>,
    paperId: string,
    options?: ProviderRequestOptions,
    hints: {
      subject?: SubjectScore;
      prepared?: Extract<ZhixueReportPlan, { version: 'v25' }>;
      route?: ExamRoute;
      forQuestion?: boolean;
    } = {},
  ) {
    const { subject, prepared, route } = hints;
    const plan = subject && subjectPlan(subject);
    if (plan?.version === 'v25') {
      const config =
        prepared ??
        (await paperReportPlan(
          modernRequest(session, options),
          plan,
          exam.examId,
          options?.signal,
        ));
      if (
        !config.modules.includes('paperCheckSheet_v2025') ||
        !readControls(subject?.providerContext).showDownloadOriginalPaper ||
        (hints.forQuestion &&
          (!config.permissions.showScoreFlag ||
            !config.modules.includes('topicAnswerSituation_v2025')))
      )
        throw new ProviderError('RESTRICTED', '智学网未开放本场考试的答题图像');
      const raw = await modernRequest(session, options)('paper/getCheckSheet', {
        examId: exam.examId,
        paperId,
      });
      await verify(session, options);
      throwIfAborted(options?.signal);
      return { raw, version: 'v25' as const };
    }
    const host = await (route?.() ?? examHost(session, exam.examId, options));
    const raw = await request(
      host,
      '/zhixuebao/report/checksheet/',
      session.accessToken,
      {
        examId: exam.examId,
        paperId,
        startSchoolYear: exam.start,
        endSchoolYear: exam.end,
      },
      options,
    );
    await verify(session, options);
    throwIfAborted(options?.signal);
    return { raw, version: 'legacy' as const, host };
  }
  function archiveRequest(
    session: AuthSession,
    action: string,
    paperId: string,
    options?: ProviderRequestOptions,
    replayable = true,
  ) {
    return request(
      'https://ali-bg.zhixue.com',
      `/api-parentReport/fileCommon/${action}`,
      session.accessToken,
      {},
      options,
      false,
      { source: 'EXAM', topicSetId: paperId },
      replayable,
    );
  }
  async function reports(
    session: AuthSession,
    exam: z.infer<typeof examContextSchema>,
    options?: ProviderRequestOptions,
    host?: string | ExamRoute,
    subject?: SubjectScore,
    plan?: ZhixueReportPlan,
    controls?: { setLevel: boolean; grade?: string; subjectCount: number; standard?: boolean },
    prepared?: Extract<ZhixueReportPlan, { version: 'v25' }>,
  ) {
    if (plan?.version === 'v25') {
      const config =
        prepared ??
        (subject
          ? await paperReportPlan(
              modernRequest(session, options),
              plan,
              exam.examId,
              options?.signal,
            )
          : plan);
      const fields = subject ? readControls(subject.providerContext) : controls;
      const oldCode = subject ? 'paperLevelTrend' : 'examLevelTrend';
      const loadLegacyTrend =
        config.modules.includes(oldCode) &&
        (!config.permissions.showLevelFlag || !fields?.setLevel);
      const [modern, legacy] = await Promise.allSettled([
        v25Sections(
          modernRequest(session, options),
          config,
          {
            examId: exam.examId,
            paperId: subject?.id,
            subjectCode: subject?.providerContext?.subjectCode,
            start: exam.start,
            end: exam.end,
            setLevel: fields?.setLevel ?? false,
            grade: subject?.grade ?? controls?.grade,
            subjectCount: controls?.subjectCount ?? 0,
            standard: subject
              ? subject.providerContext?.hasStandardTrend === 'true'
              : controls?.standard,
          },
          options?.signal,
        ),
        loadLegacyTrend
          ? zhixueReportSections(
              (path, params) =>
                request(
                  typeof host === 'string' ? host : context(session).host,
                  path,
                  session.accessToken,
                  params,
                  options,
                ),
              {
                examId: exam.examId,
                paperId: subject?.id,
                subjectCode: subject?.providerContext?.subjectCode,
                start: exam.start,
                end: exam.end,
                features: { trend: true, diagnosis: false, knowledge: false },
              },
              options?.signal,
            )
          : [],
      ]);
      throwIfAborted(options?.signal);
      if (modern.status === 'rejected') throw modern.reason;
      if (legacy.status === 'rejected') throw legacy.reason;
      return [...legacy.value, ...modern.value];
    }
    let route: Promise<string> | undefined;
    return zhixueReportSections(
      async (path, params) => {
        if (path === '/zhixuebao/report/common/rulesAndCopywriter')
          return request(www, path, session.accessToken, params, options);
        const origin =
          typeof host === 'function'
            ? await host()
            : (host ?? (await (route ??= examHost(session, exam.examId, options))));
        return request(origin, path, session.accessToken, params, options);
      },
      {
        examId: exam.examId,
        start: exam.start,
        end: exam.end,
        ...(subject
          ? { paperId: subject.id, subjectCode: subject.providerContext?.subjectCode }
          : {}),
      },
      options?.signal,
    );
  }
  const provider: ScoreProvider = {
    metadata: {
      id,
      ...providerLabels[id],
      description: '官方网页登录，支持当前学生与历史学年成绩',
      officialDomain: www,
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
    async authenticate() {
      throw new ProviderError('UNSUPPORTED', '智学网请使用官方网页登录并手动完成滑块');
    },
    webLogin: {
      // Start on a script-free official status page before clearing only the
      // official web sessions and returning through the official SSO logout.
      url: `${www}/loginState/`,
      allowedOrigins: [
        www,
        'https://ali-bg.zhixue.com',
        'https://sso.zhixue.com',
        'https://open.changyan.com',
      ],
      script: zhixueLoginScript,
      async authenticate(payload) {
        const input = parse(loginSchema, payload, '登录材料');
        const user = parse(
          userSchema,
          await request(www, '/zhixuebao/base/common/getUserInfo', input.token),
          '用户',
        );
        if (
          user.userType !== input.userType ||
          (input.accountId && user.userId !== input.accountId)
        )
          throw new ProviderError('RESTRICTED', '网页账号或身份与报告不一致，请重新官方网页登录');
        if (user.curChildId !== input.student.id)
          throw new ProviderError('RESTRICTED', '网页学生与报告学生不一致，请重新进入官方成绩报告');
        const route = parse(
          z.object({ host: z.string() }),
          await request(
            www,
            '/routingconfig/reportRoutingConfig/getReportCloudRoutingHostByUserId',
            input.token,
            { userId: user.userId },
          ),
          '用户路由',
        );
        const session: AuthSession = {
          providerId: id,
          accountId: user.userId,
          accessToken: input.token,
          expiresAt: expiresAt(input.token),
          providerContext: {
            userType: user.userType,
            studentId: user.curChildId,
            studentName: input.student.name,
            ...(input.student.schoolName ? { schoolName: input.student.schoolName } : {}),
            host: zhixueOfficialHost(route.host),
          },
        };
        await verify(session);
        await years(session);
        return session;
      },
    },
    async getProfile(session, options) {
      const data = await verifyHome(session, options);
      return {
        id: data.studentId,
        displayName: data.studentName,
        schoolName: data.schoolName,
        selected: true,
      };
    },
    async getAcademicYears(session, options) {
      await verifyHome(session, options);
      const values = await years(session, options);
      const selected = currentYear(values);
      return [...values]
        .sort((a, b) =>
          a === selected ? -1 : b === selected ? 1 : Number(b.beginTime) - Number(a.beginTime),
        )
        .map((year) => ({ id: year.code, label: year.name || year.code }));
    },
    async getExamList(session, page, options) {
      const data = await verify(session, options);
      const values = await years(session, options, page ?? {});
      const year = page?.academicYear
        ? values.find((value) => value.code === page.academicYear)
        : currentYear(values);
      if (!year) throw new ProviderError('NOT_FOUND', '所选学年已不可用，请重新选择');
      const key = JSON.stringify([
        session.accountId,
        data.studentId,
        session.accessToken,
        year.code,
      ]);
      const offset = page?.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0)
        throw new ProviderError('NOT_FOUND', '分页位置无效');
      // A failed refresh must not invalidate the cursor of the still-visible pages.
      const checkpoints =
        offset === 0
          ? new Map<number, Cursor>([[0, { pageIndex: 1, actualPosition: 0 }]])
          : cursors.get(key);
      const cursor = checkpoints?.get(offset);
      if (!cursor) throw new ProviderError('RESTRICTED', '分页状态已重置，请下拉刷新考试列表');
      if (cursor.ended) return [];
      const result = parse(
        pageSchema,
        await request(
          data.host,
          '/zhixuebao/report/exam/getUserExamList',
          session.accessToken,
          {
            pageIndex: cursor.pageIndex,
            pageSize: 10,
            actualPosition: cursor.actualPosition,
            startSchoolYear: year.beginTime,
            endSchoolYear: year.endTime,
          },
          options,
        ),
        '考试列表',
      );
      if (
        result.hasNextPage &&
        (!result.examList.length || result.pagination.pageIndex <= cursor.pageIndex)
      )
        throw new ProviderError('UNKNOWN', '智学网分页未前进，请重新刷新');
      // Until cross-student token semantics are verified, check again after
      // reading content so a server-side selection change is not displayed.
      await verify(session, options);
      throwIfAborted(options?.signal);
      const categories: Record<string, string> = {
        monthlyExam: '月考',
        weeklyExam: '周测',
        midtermExam: '期中考试',
        unifiedExam: '统考',
      };
      const exams = result.examList.map((exam) => ({
        id: `zx1.${bytesToBase64(
          utf8ToBytes(
            JSON.stringify({
              v: 1,
              examId: exam.examId,
              studentId: data.studentId,
              start: year.beginTime,
              end: year.endTime,
            }),
          ),
        )
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '')}`,
        name: exam.examName,
        date:
          exam.examCreateDateTime === undefined
            ? undefined
            : new Date(exam.examCreateDateTime + 8 * 3600000).toISOString().slice(0, 10),
        category: categories[exam.examType ?? ''] ?? '其它',
      }));
      checkpoints!.set(offset + exams.length, { ...result.pagination, ended: !result.hasNextPage });
      if (offset === 0 && !revoked.has(session)) {
        cursors.delete(key);
        if (cursors.size >= 32) cursors.delete(cursors.keys().next().value!);
        cursors.set(key, checkpoints!);
      }
      return exams.length ? Object.assign(exams, { hasNextPage: result.hasNextPage }) : exams;
    },
    async getExamResult(session, examId, options) {
      const data = await verify(session, options);
      const exam = decodeExam(examId, data.studentId);
      const { host, plan, main } = await loadReportMain(session, exam, options);
      const visibility = reportVisibility(plan);
      const { canScore, canLevel } = visibility;
      const subjects = main.paperList.map((paper) => reportSubject(paper, plan, visibility));
      if (plan.version === 'v25')
        for (const paper of main.absentPaperList ?? [])
          subjects.push({ id: paper.paperId, subject: paper.subjectName, status: 'absent' });
      // A single paper is the whole exam; use its score in the same summary UI.
      // Keep an explicit official total authoritative and never sum multiple papers.
      const total =
        main.totalScore ?? (main.paperList.length === 1 ? main.paperList[0] : undefined);
      const examName = main.totalScore?.examName?.trim();
      const result: ExamResult = {
        examId,
        displayExamId: exam.examId,
        examName: examName || '考试报告',
        ...(!examName ? { examNameIsFallback: true } : {}),
        subjects,
      };
      if (total) {
        result.totalScore = canScore ? number(total.userScore) : undefined;
        result.maxTotalScore = maxScore(total);
        result.grade = canLevel ? total.userLevel || undefined : undefined;
        if (canScore && total.hasAssignScore) {
          result.originalTotalScore = number(total.preAssignScore);
          result.originalMaxTotalScore = number(total.standardScore);
        }
      }
      result.reportSections = await reports(session, exam, options, host, undefined, plan, {
        setLevel: total?.setLevel ?? false,
        grade: result.grade,
        subjectCount: main.paperList.length,
        standard: number(total?.tScore) !== undefined,
      });
      await verify(session, options);
      throwIfAborted(options?.signal);
      return result;
    },
    async getSubjectDetail(session, examId, subjectId, cachedResult, options) {
      const { exam, subject, route } = await sheetSubject(
        session,
        examId,
        subjectId,
        cachedResult,
        options,
      );
      const detail = {
        subjectId,
        subject: subject.subject,
        score: subject.score,
        maxScore: subject.maxScore,
        grade: subject.grade,
        providerContext: subject.providerContext,
      };
      let source: QuestionSource | undefined;
      function readQuestions(raw: unknown, normalized: unknown, host?: string) {
        const index: ZhixueQuestionIndex = new Map();
        const parsed = zhixueQuestions(normalized, subject, index);
        if (index.size && parsed.answerSheets?.length) {
          source = {
            owner: homeKey(session),
            examId,
            subjectId,
            reportId: options?.reportId,
            host,
            expiresAt: Date.now() + 60_000,
            pages: parsed.answerSheets.length,
            index,
            fingerprint: questionFingerprint(raw, !host),
          };
        }
        return parsed;
      }
      function finish(result: SubjectDetail) {
        throwIfAborted(options?.signal);
        if (source && result.answerSheets?.length) questionSources.set(result, source);
        return result;
      }
      const plan = subjectPlan(subject);
      if (plan?.version === 'v25') {
        const req = modernRequest(session, options);
        const config = await paperReportPlan(req, plan, exam.examId, options?.signal);
        const visibleDetail = {
          ...detail,
          score:
            config.modules.includes('completeReportMain_v2025') && config.permissions.showScoreFlag
              ? detail.score
              : undefined,
          grade:
            config.modules.includes('completeReportMain_v2025') && config.permissions.showLevelFlag
              ? detail.grade
              : undefined,
          providerContext: config.permissions.showScoreFlag ? detail.providerContext : undefined,
        };
        // 权限确认后同步启动趋势分析。提前接住拒绝，避免小题失败时留下未处理的异常。
        const sectionsTask = Promise.allSettled([
          reports(session, exam, options, undefined, subject, plan, undefined, config),
        ]);
        let questions: ReturnType<typeof zhixueQuestions> = { questions: [] };
        let averageScore: number | undefined;
        let answerSheets: AnswerSheet[] | undefined;
        if (
          config.permissions.showScoreFlag &&
          config.modules.includes('topicAnswerSituation_v2025')
        ) {
          let sheetQuestions: ReturnType<typeof zhixueQuestions>['questions'] = [];
          let correctAnswers = new Map<string, string>();
          const loadSheet = async () => {
            if (
              config.modules.includes('paperCheckSheet_v2025') &&
              readControls(subject.providerContext).showDownloadOriginalPaper
            ) {
              try {
                const { raw } = await checksheet(session, exam, subjectId, options, {
                  subject,
                  prepared: config,
                });
                const sheetRaw = normalizeV25Sheet(raw);
                const parsed = readQuestions(raw, sheetRaw);
                sheetQuestions = parsed.questions;
                correctAnswers = v25ObjectAnswers(sheetRaw);
                answerSheets = parsed.answerSheets;
              } catch (error) {
                throwIfAborted(options?.signal);
                if (
                  !(error instanceof ProviderError) ||
                  error instanceof StudentChangedError ||
                  isLoginRequiredError(error)
                )
                  throw error;
                // The full-sheet endpoint remains available through getAnswerSheets.
                // A missing optional region map must not imply that the whole answer
                // image is unavailable or add a warning above otherwise valid scores.
              }
            }
          };
          const controls = readControls(subject.providerContext);
          const analyze =
            controls.showKnowledge &&
            controls.showDownloadOriginalPaper &&
            config.modules.includes('paperAnalysis_v2025');
          const params = { examId: exam.examId, paperId: subjectId };
          const [sheet, answers, analysis] = await Promise.allSettled([
            loadSheet(),
            req('paper/getAnswerInfo', params),
            analyze ? req('paper/getPaperAnalysis', params) : undefined,
          ]);
          throwIfAborted(options?.signal);
          // The sheet also verifies the current student. Never retry a different student.
          if (sheet.status === 'rejected' && sheet.reason instanceof StudentChangedError)
            throw sheet.reason;
          for (const outcome of [sheet, answers, analysis]) {
            if (outcome.status === 'rejected' && isLoginRequiredError(outcome.reason))
              throw outcome.reason;
          }
          if (sheet.status === 'rejected') throw sheet.reason;
          if (answers.status === 'rejected') throw answers.reason;
          const answerInfo = answers.value;
          const questionReport = v25QuestionReport(answerInfo, sheetQuestions, correctAnswers);
          averageScore = questionReport.averageScore;
          questions = { questions: questionReport.questions };
          if (analyze) {
            try {
              if (analysis.status === 'rejected') throw analysis.reason;
              questions = zhixueQuestionAnswers(questions.questions, analysis.value);
            } catch (error) {
              throwIfAborted(options?.signal);
              if (!(error instanceof ProviderError)) throw error;
              questions.questionNotice = '参考答案暂不可用，已保留小题得分与我的作答。';
            }
          }
        } else questions.questionNotice = '智学网未开放本场考试的小题作答模块';
        const [sections] = await sectionsTask;
        throwIfAborted(options?.signal);
        if (sections.status === 'rejected') throw sections.reason;
        const reportSections = sections.value;
        await verify(session, options);
        return finish({
          ...visibleDetail,
          ...questions,
          ...(answerSheets ? { answerSheets } : {}),
          reportSections,
          ...(averageScore !== undefined
            ? {
                statistics: [
                  {
                    scope:
                      subject.providerContext?.originalScore !== undefined ? '学校原始' : '学校',
                    averageScore,
                  },
                ],
              }
            : {}),
        });
      }
      const complete = async (parsed: ReturnType<typeof zhixueQuestions>) => {
        const reportSections = await reports(session, exam, options, route, subject);
        await verify(session, options);
        return finish({ ...detail, ...parsed, reportSections });
      };
      let parsed: ReturnType<typeof zhixueQuestions>;
      try {
        const { raw, host } = await checksheet(session, exam, subjectId, options, { route });
        parsed = readQuestions(raw, raw, host);
      } catch (error) {
        if (error instanceof StudentChangedError) throw error;
        if (!(error instanceof ProviderError) || !['NOT_FOUND', 'RESTRICTED'].includes(error.code))
          throw error;
        return complete({ questions: [], questionNotice: error.message });
      }
      if (!parsed.questions.some((question) => question.kind === 'objective'))
        return complete(parsed);
      try {
        const analysis = await request(
          www,
          '/zxbReport/report/getPaperAnalysis',
          session.accessToken,
          { examId: exam.examId, paperId: subjectId },
          options,
        );
        parsed = { ...parsed, ...zhixueQuestionAnswers(parsed.questions, analysis) };
      } catch (error) {
        throwIfAborted(options?.signal);
        if (!(error instanceof ProviderError) || error.code === 'SESSION_EXPIRED') throw error;
        parsed.questionNotice =
          error.code === 'NOT_FOUND'
            ? '智学网尚未提供本场考试的选择题正确答案。'
            : error.code === 'RESTRICTED'
              ? '智学网暂未开放本场考试的正确答案。'
              : '正确答案暂时加载失败，可下拉刷新重试；已有得分与我的答案仍可查看。';
      }
      return complete(parsed);
    },
    async getAnswerSheets(session, examId, subjectId, cachedResult, options) {
      const { exam, subject, route } = await sheetSubject(
        session,
        examId,
        subjectId,
        cachedResult,
        options,
      );
      const { raw, version } = await checksheet(session, exam, subjectId, options, {
        subject,
        route,
      });
      return zhixueSheets(raw, subjectId, subject.subject, version);
    },
    async getSheetArchiveState(session, examId, subjectId, options) {
      // Verify the student, exam ownership and that the paper belongs to this exam
      // before touching the platform's file archive endpoints.
      await verifyArchiveSubject(session, examId, subjectId, options);
      // The official report client treats anything except an explicit
      // canRestore=true as the deep archive tier.
      const permission = parse(
        archiveRestorePermissionSchema,
        await archiveRequest(session, 'canRestoreArchiveImages', subjectId, options),
        '归档权限',
      );
      if (permission?.canRestore !== true)
        return { tier: 'deep', restoring: false } satisfies SheetArchiveState;
      const status = parse(
        archiveRestoreStatusSchema,
        await archiveRequest(session, 'getArchiveImageRestoreStatus', subjectId, options),
        '归档状态',
      );
      const restoring = status?.restoring === true;
      return {
        tier: 'cold',
        restoring,
        ...(restoring && status?.remainingSeconds !== undefined
          ? { remainingSeconds: status.remainingSeconds }
          : {}),
      } satisfies SheetArchiveState;
    },
    async restoreSheetArchive(session, examId, subjectId, options) {
      await verifyArchiveSubject(session, examId, subjectId, options);
      // Write request: callers must only invoke this from an explicit user action.
      // Never replay it automatically, even for the official clock-calibration error.
      await archiveRequest(session, 'restoreArchiveImages', subjectId, options, false);
    },
    async getQuestionAnswerSheets(session, examId, subjectId, questionId, cachedResult, options) {
      const { exam, subject, route } = await sheetSubject(
        session,
        examId,
        subjectId,
        cachedResult,
        options,
      );
      const cached = options?.cachedSubject && questionSources.get(options.cachedSubject);
      const source =
        cached &&
        cached.expiresAt > Date.now() &&
        cached.owner === homeKey(session) &&
        cached.examId === examId &&
        cached.subjectId === subjectId &&
        cached.reportId === options?.reportId &&
        cached.index.has(questionId)
          ? cached
          : undefined;
      // 旧协议的开放状态仅由 checksheet 返回。两版都实时取图并保留读取前后的学生核验。
      const host = cachedResult?.examId === examId && source?.host;
      const { raw, version } = await checksheet(session, exam, subjectId, options, {
        subject,
        route: host ? async () => host : route,
        forQuestion: true,
      });
      if (source && !!source.host === (version === 'legacy')) {
        const fingerprint = await source.fingerprint;
        if (fingerprint && fingerprint === (await questionFingerprint(raw, version === 'v25'))) {
          throwIfAborted(options?.signal);
          const images = zhixueSheets(raw, subjectId, subject.subject, version);
          if (images.length === source.pages)
            return indexedQuestionSheets(source.index, images, questionId);
        }
      }
      const sheets = zhixueQuestionSheets(
        version === 'v25' ? normalizeV25Sheet(raw) : raw,
        subjectId,
        subject.subject,
        questionId,
      );
      throwIfAborted(options?.signal);
      return sheets;
    },
    async logout(session) {
      revoked.add(session);
      const scope = homeKey(session);
      homeChecks.cancel(scope);
      yearReads.cancel(scope);
      yearCache.delete(scope);
      for (const key of cursors.keys()) {
        const [parent, , token] = JSON.parse(key) as string[];
        if (parent === session.accountId && token === session.accessToken) cursors.delete(key);
      }
    },
  };
  return provider;
}
export const zhixueProvider = createZhixueProvider();
