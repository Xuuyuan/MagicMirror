import { createZhixueProvider, zhixueOfficialHost } from '../providers/zhixue';
import { zhixueLoginScript } from '../providers/zhixue-login';
import { bytesToBase64, utf8ToBytes } from '../providers/codec';
import {
  clearDiagnostics,
  diagnosticSnapshot,
  setDiagnosticDebugMode,
} from '../services/diagnostics';
import type { AuthSession } from '../domain/models';
const { runInNewContext } = jest.requireActual<{
  runInNewContext: (code: string, context: object) => unknown;
}>('node:vm');

jest.mock('expo-crypto', () => ({
  randomUUID: () => 'fictional-guid',
  CryptoDigestAlgorithm: { MD5: 'MD5', SHA256: 'SHA-256' },
  digestStringAsync: jest.fn(async (algorithm: string, value: string) =>
    jest
      .requireActual<{
        createHash: (algorithm: string) => {
          update: (input: string) => { digest: (format: string) => string };
        };
      }>('node:crypto')
      .createHash(algorithm === 'SHA-256' ? 'sha256' : 'md5')
      .update(value)
      .digest('hex'),
  ),
}));
// All identities, dates, scores and tokens here are invented fixtures.
const www = 'https://www.zhixue.com';
const user = { userId: 'fictional-parent', curChildId: 'fictional-student', userType: 'PARENT' };
const years = [
  {
    code: '2098-2099',
    name: '2098–2099学年',
    beginTime: '4069872000000',
    endTime: '4101407999000',
  },
  { code: '2020-2021', name: '虚构历史学年', beginTime: '1596240000000', endTime: '1627775999000' },
];
const token = `fictional.${bytesToBase64(utf8ToBytes(JSON.stringify({ exp: 4102444800 })))}.fictional`;
const payload = {
  token,
  student: { id: user.curChildId, name: '虚构学生', schoolName: '虚构中学' },
};
const session: AuthSession = {
  providerId: 'zhixue',
  accountId: user.userId,
  accessToken: token,
  providerContext: { studentId: user.curChildId, studentName: payload.student.name, host: www },
};
const exam = (index: number) => ({
  examId: `fictional-exam-${index}`,
  examName: `虚构考试${index}`,
  examCreateDateTime: 1600000000000,
  examType: 'monthlyExam',
  hasExamReport: false,
  score: 0,
});
type Handler = (url: URL, init: RequestInit) => unknown;
function setup(handler?: Handler) {
  const transport = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    let body = handler?.(url, init ?? {});
    if (body === undefined) {
      if (url.pathname.endsWith('/getUserInfo')) body = { errorCode: 0, result: user };
      else if (url.pathname.endsWith('/academicYear')) body = { errorCode: 0, result: years };
      else if (url.pathname.endsWith('/getModules'))
        body = {
          errorCode: 0,
          result: [
            { code: 'completeReportMain' },
            { code: 'examLevelTrend' },
            { code: 'examSubjectDiagnosis' },
          ],
        };
      else if (
        url.pathname.includes('RoutingHost') ||
        url.pathname.endsWith('/getHostByBusinessId')
      )
        body = { code: 200, data: { host: www + '/' } };
      else throw new Error('Unexpected fictional request');
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers({
        'content-type': 'application/json',
        'set-cookie': 'fictional-session=fictional-cookie; HttpOnly',
      }),
      json: async () => body,
      clone: () => ({ text: async () => JSON.stringify(body) }),
    } as Response;
  });
  return { provider: createZhixueProvider(transport), transport };
}
afterEach(() => {
  setDiagnosticDebugMode(false);
  clearDiagnostics();
});
it('prepares a fresh official login without globally clearing WebView cookies', () => {
  const { provider } = setup();
  const entry = new URL(provider.webLogin!.url);
  expect(entry.origin).toBe(www);
  expect(entry.pathname).toBe('/loginState/');
  expect(provider.webLogin!.allowedOrigins).toContain('https://sso.zhixue.com');
  expect(provider.webLogin!.allowedOrigins).toContain('https://open.changyan.com');
});
it('validates web session and profile without requiring exams, passwords or cookies', async () => {
  const { provider, transport } = setup();
  const value = await provider.webLogin!.authenticate(payload);
  expect(value).toMatchObject({
    accountId: user.userId,
    accessToken: token,
    expiresAt: 4102444800000,
  });
  expect(await provider.getProfile(value)).toMatchObject({
    id: user.curChildId,
    displayName: payload.student.name,
  });
  for (const [url, init] of transport.mock.calls) {
    expect(String(url)).not.toContain(token);
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
    const headers = new Headers(init!.headers);
    expect(headers.get('XToken')).toBe(token);
    expect(headers.get('Cookie')).toBeNull();
    expect(headers.get('authtoken')).toMatch(/^[a-f0-9]{32}$/);
  }
  expect(provider.getProfiles).toBeUndefined();
  expect(provider.selectProfile).toBeUndefined();
  expect(provider.refreshSession).toBeUndefined();
  expect(diagnosticSnapshot()).toEqual([]);
});
it('rejects a mismatched current student and refuses password login', async () => {
  const { provider } = setup();
  await expect(
    provider.webLogin!.authenticate({ ...payload, student: { ...payload.student, id: 'other' } }),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
  await expect(provider.authenticate('fictional', 'fictional')).rejects.toMatchObject({
    code: 'UNSUPPORTED',
  });
});
it('authenticates a student and reuses the report chain with role-aware identity checks', async () => {
  const studentUser = {
    userId: 'fictional-self',
    curChildId: 'fictional-self',
    userType: 'STUDENT',
  };
  let currentUser = studentUser;
  const { provider } = setup((url) => {
    if (url.pathname.endsWith('/getUserInfo')) return { errorCode: 0, result: currentUser };
    if (url.pathname.endsWith('/getUserExamList'))
      return {
        errorCode: 0,
        result: {
          examList: [exam(1)],
          hasNextPage: false,
          pagination: { pageIndex: 2, actualPosition: 0 },
        },
      };
    if (url.pathname.endsWith('/getReportMain'))
      return {
        errorCode: 0,
        result: {
          paperList: [
            { paperId: 'paper', subjectName: '虚构语文', userScore: 80, standardScore: 100 },
          ],
        },
      };
    if (url.pathname.endsWith('/checksheet/')) return { errorCode: 0, result: sheetFixture };
  });
  const studentPayload = {
    token,
    accountId: studentUser.userId,
    userType: 'STUDENT',
    student: { id: studentUser.curChildId, name: '虚构本人' },
  };
  const value = await provider.webLogin!.authenticate(studentPayload);
  expect(value.providerContext?.userType).toBe('STUDENT');
  expect(await provider.getProfile(value)).toMatchObject({
    id: studentUser.curChildId,
    displayName: '虚构本人',
    schoolName: undefined,
  });
  expect(await provider.getAcademicYears!(value)).toHaveLength(2);
  const list = await provider.getExamList(value, { academicYear: years[1].code });
  const result = await provider.getExamResult(value, list[0].id);
  expect(result.examId).toBe(list[0].id);
  expect(result.displayExamId).toBe('fictional-exam-1');
  expect(result.totalScore).toBe(80);
  expect(await provider.getAnswerSheets!(value, list[0].id, 'paper', result)).toHaveLength(2);
  currentUser = { ...studentUser, userType: 'PARENT' };
  await expect(provider.getProfile(value)).rejects.toMatchObject({ code: 'RESTRICTED' });
  currentUser = { ...studentUser, curChildId: 'fictional-other' };
  await expect(provider.getProfile(value)).rejects.toMatchObject({ code: 'RESTRICTED' });
  await expect(
    provider.webLogin!.authenticate({ ...studentPayload, accountId: 'fictional-other' }),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
});
it('rejects role mismatches and student snapshots without an explicit account identity', async () => {
  const { provider } = setup();
  await expect(
    provider.webLogin!.authenticate({ ...payload, userType: 'STUDENT' }),
  ).rejects.toMatchObject({ code: 'UNKNOWN' });
  await expect(
    provider.webLogin!.authenticate({ ...payload, userType: 'STUDENT', accountId: user.userId }),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
  await expect(
    provider.getProfile({
      ...session,
      providerContext: { ...session.providerContext, userType: 'STUDENT' },
    }),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
});
it('uses mixed official modules for v25 results, blocks closed analysis and preserves legacy metadata', async () => {
  const encoded = await examId();
  const perms = { showScoreFlag: true, showLevelFlag: true };
  const controls = { setLevel: true, showDownloadOriginalPaper: true, showKnowledge: false };
  let switchOnSheet = false;
  let changedStudent = false;
  const modernSheet = {
    ...sheetFixture,
    sheetImages: ['https://fictional-storage.example/page-1.png'],
    showSingleCorrectTag: false,
    sheetDatas: JSON.stringify({
      userAnswerRecordDTO: {
        answerRecordDetails: [
          {
            topicNumber: 1,
            dispTitle: '1',
            score: 0,
            standardScore: 4,
            isCandidate: false,
            isSelected: '',
            subTopics: '',
            answerType: 's01Text',
            answer: 'B',
          },
        ],
      },
    }),
  };
  const { provider, transport } = setup((url) => {
    if (url.pathname.startsWith('/api-parentReport/')) {
      if (url.pathname.endsWith('/getModules'))
        return {
          errorCode: 0,
          result: (url.searchParams.get('tag') === 'ZXB_REPORT_PAPER_V25'
            ? [
                'completeReportMain_v2025',
                'paperLevelTrend_v2025',
                'topicAnswerSituation_v2025',
                'paperCheckSheet_v2025',
                'paperAnalysis_v2025',
              ]
            : ['completeReportMain_v2025', 'examSubjectBalance_v2025', 'examLevelTrend']
          ).map((code) => ({ code })),
        };
      if (url.pathname.endsWith('/queryModuleIndicatorPermission'))
        return { errorCode: 0, result: perms };
      if (url.pathname.endsWith('/getReportMain'))
        return {
          errorCode: 0,
          result: {
            paperList: [
              {
                ...controls,
                paperId: 'paper',
                subjectName: '虚构物理',
                subjectCode: '05',
                userLevel: 'C',
                userScore: 41,
                standardScore: 100,
              },
              { ...controls, paperId: 'en', subjectName: '虚构英语' },
              { ...controls, paperId: 'math', subjectName: '虚构数学' },
            ],
            totalScore: { userLevel: '2B/1C', setLevel: false, userScore: 100, standardScore: 300 },
          },
        };
      if (url.pathname.endsWith('/getSubjectBalance'))
        return {
          errorCode: 0,
          result: { list: [{ subjectName: '虚构物理', thisLevel: -3.2, mediumLevel: 0 }] },
        };
      if (url.pathname.endsWith('/getLevelTrend'))
        return {
          errorCode: 0,
          result: { list: [{ dataList: [{ id: 'paper', level: 'E', name: '本次' }] }] },
        };
      if (url.pathname.endsWith('/getCheckSheet')) {
        changedStudent = switchOnSheet;
        return { errorCode: 0, result: modernSheet };
      }
      if (controls.showKnowledge && url.pathname.endsWith('/getAnswerInfo'))
        throw new Error('offline');
      if (url.pathname.endsWith('/getPaperAnalysis')) return { errorCode: 3001 };
      if (url.pathname.endsWith('/getAnswerInfo'))
        return {
          errorCode: 0,
          result: {
            answerInfoDTOList: [
              { topicNumber: 1, dispTitle: '1', score: 0, standardScore: 4, gradeAvgScore: 2.345 },
            ],
          },
        };
      throw new Error('Unapproved modern request');
    }
    if (changedStudent && url.pathname.endsWith('/getUserInfo'))
      return { errorCode: 0, result: { ...user, curChildId: 'other' } };
    if (url.pathname.endsWith('/getLevelTrend'))
      return {
        errorCode: 0,
        result: {
          list: [
            {
              tag: { code: 'clazz' },
              dataList: [{ id: url.searchParams.get('examId'), level: 'D等' }],
            },
          ],
        },
      };
  });
  const originalTransport = transport.getMockImplementation()!;
  let inFlight = 0;
  let peak = 0;
  transport.mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/getSubjectBalance') || path.endsWith('/getLevelTrend')) {
      peak = Math.max(peak, ++inFlight);
      await new Promise<void>((resolve) => setImmediate(resolve));
      inFlight--;
    }
    return originalTransport(input, init);
  });
  const result = await provider.getExamResult(session, encoded);
  expect(peak).toBe(2);
  expect(result.grade).toBe('2B/1C');
  expect(result.notice).toBeUndefined();
  expect(result.reportSections?.map((s) => s.id)).toEqual([
    'zhixue-trend',
    'zhixue-subject-balance',
  ]);
  expect(result.reportSections?.find((s) => s.radar)?.radar?.scale).toEqual({
    min: -4,
    max: 4,
    reference: 0,
  });
  const detail = await provider.getSubjectDetail!(session, encoded, 'paper', result);
  expect(detail.answerSheets).toEqual([
    {
      subjectId: 'paper',
      subject: detail.subject,
      url: modernSheet.sheetImages[0],
      watermarked: false,
    },
  ]);
  expect(
    transport.mock.calls.filter(([url]) => String(url).includes('/getCheckSheet')),
  ).toHaveLength(1);
  expect(detail.questions?.[0]).toMatchObject({ id: '1', score: 0, myAnswer: 'B' });
  expect(detail.questionNotice).toBeUndefined();
  expect(detail.questions?.[0].answer).toBeUndefined();
  expect(detail.reportSections).toEqual([]);
  expect(detail.questions?.[0].providerContext?.schoolAverage).toBe('2.35');
  expect(detail.statistics).toEqual([{ scope: '学校', averageScore: 2.35 }]);
  expect(
    transport.mock.calls.some(
      ([u]) => new URL(String(u)).pathname === '/api-parentReport/report/exam/getLevelTrend',
    ),
  ).toBe(false);
  expect(
    transport.mock.calls.some(([u]) =>
      new URL(String(u)).pathname.endsWith('/getKnowledgeHoldInfo'),
    ),
  ).toBe(false);
  expect(await provider.getAnswerSheets!(session, encoded, 'paper', result)).toHaveLength(1);
  expect(
    transport.mock.calls.some(([u]) => new URL(String(u)).pathname.endsWith('/getPaperAnalysis')),
  ).toBe(false);
  expect(
    transport.mock.calls.some(([u]) =>
      new URL(String(u)).pathname.endsWith('/getSubjectDiagnosis'),
    ),
  ).toBe(false);
  for (const [u, init] of transport.mock.calls) {
    const url = new URL(String(u));
    if (url.pathname.startsWith('/api-parentReport/')) {
      expect(new Headers(init!.headers).get('sucUserToken')).toBe(token);
      expect(url.searchParams.get('token')).toBe(token);
    }
  }
  expect(
    transport.mock.calls.filter(([u]) => {
      const url = new URL(String(u));
      return (
        url.pathname.endsWith('/getModules') &&
        url.searchParams.get('tag') === 'ZXB_REPORT_PAPER_V25'
      );
    }),
  ).toHaveLength(2);
  perms.showScoreFlag = false;
  perms.showLevelFlag = false;
  const hidden = await provider.getExamResult(session, encoded);
  expect(hidden.subjects[0].score).toBeUndefined();
  expect(hidden.subjects[0].grade).toBeUndefined();
  expect(hidden.totalScore).toBeUndefined();
  expect(hidden.originalTotalScore).toBeUndefined();
  controls.showKnowledge = true;
  perms.showScoreFlag = true;
  perms.showLevelFlag = true;
  const open = await provider.getExamResult(session, encoded);
  const load = () => provider.getSubjectDetail!(session, encoded, 'paper', open);
  await expect(load()).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  switchOnSheet = true;
  await expect(load()).rejects.toMatchObject({ code: 'RESTRICTED' });
});
it.each([
  'https://evil.test/',
  'http://www.zhixue.com/',
  'https://www.zhixue.com.evil.test/',
  'https://user@www.zhixue.com/',
  'https://www.zhixue.com:444/',
  'https://ali-bg.zhixue.com/arbitrary',
])('refuses unsafe route %s', (host) => {
  expect(() => zhixueOfficialHost(host)).toThrow();
});
it('loads modern modules alongside the exam route but blocks follow-up requests on an unsafe host', async () => {
  const encoded = await examId();
  const { provider, transport } = setup((url) => {
    if (url.pathname.endsWith('/getHostByBusinessId'))
      return { code: 200, data: { host: 'https://fictional.invalid/' } };
    if (url.pathname.endsWith('/getModules'))
      return { errorCode: 0, result: [{ code: 'completeReportMain_v2025' }] };
  });
  const original = transport.getMockImplementation()!;
  let routing = false;
  let concurrent = false;
  transport.mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/getHostByBusinessId')) {
      routing = true;
      await new Promise<void>((resolve) => setImmediate(resolve));
      routing = false;
    }
    if (path.endsWith('/getModules')) concurrent = routing;
    return original(input, init);
  });
  await expect(provider.getExamResult(session, encoded)).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
  expect(concurrent).toBe(true);
  expect(
    transport.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').pop()),
  ).toEqual(['getUserInfo', 'getHostByBusinessId', 'getModules']);
});
it.each([
  [3001, 'SESSION_EXPIRED'],
  [1111, 'RESTRICTED'],
  [40217, 'NETWORK'],
] as const)('路由断网时仍优先处理模块授权错误 %s', async (errorCode, code) => {
  const encoded = await examId();
  const { provider, transport } = setup((url) => {
    if (url.pathname.endsWith('/getHostByBusinessId')) throw new Error('offline');
    if (url.pathname.endsWith('/getModules')) return { errorCode };
  });
  await expect(provider.getExamResult(session, encoded)).rejects.toMatchObject({ code });
  expect(transport).toHaveBeenCalledTimes(3);
});
it('shares only concurrent homepage checks and reuses the selected year between fresh identity checks', async () => {
  const { provider, transport } = setup((url) => {
    if (url.pathname.endsWith('/getUserExamList'))
      return {
        errorCode: 0,
        result: {
          examList: [exam(1)],
          hasNextPage: false,
          pagination: { pageIndex: 2, actualPosition: 0 },
        },
      };
  });
  const [profile, available] = await Promise.all([
    provider.getProfile(session),
    provider.getAcademicYears!({ ...session }),
  ]);
  expect(profile.id).toBe(user.curChildId);
  const page = { academicYear: available[0].id };
  await provider.getExamList({ ...session }, page);
  const paths = () =>
    transport.mock.calls.map(([input]) => new URL(String(input)).pathname.split('/').pop());
  expect(paths()).toEqual([
    'getUserInfo',
    'academicYear',
    'getUserInfo',
    'getUserExamList',
    'getUserInfo',
  ]);
  const other = { ...session, accessToken: 'different' };
  await provider.getExamList(other, page);
  await provider.logout({ ...session });
  await provider.getExamList({ ...session }, page);
  await provider.getExamList(other, page);
  expect(paths().filter((path) => path === 'academicYear')).toHaveLength(3);
  const later = Date.now() + 61_000;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
  try {
    await provider.getExamList(other, page);
    expect(paths().filter((path) => path === 'academicYear')).toHaveLength(4);
  } finally {
    clock.mockRestore();
  }
});
it('keeps homepage verification isolated across students and independent on cancellation', async () => {
  const { provider, transport } = setup();
  const controller = new AbortController();
  const profile = provider.getProfile(session, { signal: controller.signal });
  const available = provider.getAcademicYears!({ ...session });
  const other = provider.getProfile({
    ...session,
    providerContext: { ...session.providerContext, studentId: 'other' },
  });
  controller.abort();
  await Promise.all([
    expect(profile).rejects.toMatchObject({ name: 'AbortError' }),
    expect(available).resolves.toHaveLength(2),
    expect(other).rejects.toMatchObject({ code: 'RESTRICTED' }),
  ]);
  expect(transport.mock.calls.filter(([u]) => String(u).includes('/getUserInfo'))).toHaveLength(2);
});
it('follows the official next cursor for 10/10/8 exams, preserves historical context and stops at the end', async () => {
  const queries: URL[] = [];
  const { provider, transport } = setup((url) => {
    if (!url.pathname.endsWith('/getUserExamList')) return;
    queries.push(url);
    const page = Number(url.searchParams.get('pageIndex'));
    return {
      errorCode: 0,
      result: {
        examList: Array.from({ length: page === 3 ? 8 : 10 }, (_, i) => exam((page - 1) * 10 + i)),
        hasNextPage: page < 3,
        pagination: { pageIndex: page + 1, actualPosition: page * 3 },
      },
    };
  });
  const all = [];
  for (const offset of [0, 10, 20, 28]) {
    const page = await provider.getExamList(session, { offset, academicYear: years[1].code });
    if (page.length) expect(page.hasNextPage).toBe(offset < 20);
    all.push(...page);
  }
  expect(all).toHaveLength(28);
  expect(new Set(all.map((value) => value.id)).size).toBe(28);
  expect(all[0].hasResult).toBeUndefined();
  expect(all[0].availability).toBeUndefined();
  expect(queries.map((url) => url.searchParams.get('actualPosition'))).toEqual(['0', '3', '6']);
  expect(queries.map((url) => url.searchParams.get('startSchoolYear'))).toEqual([
    years[1].beginTime,
    years[1].beginTime,
    years[1].beginTime,
  ]);
  expect(transport.mock.calls.length).toBeGreaterThan(3);
  expect((await provider.getAcademicYears!(session)).map((value) => value.id)).toContain(
    years[1].code,
  );
});
it('keeps the prior cursor when refreshing the first page fails', async () => {
  let refresh = false;
  const { provider } = setup((url) => {
    if (!url.pathname.endsWith('/getUserExamList')) return;
    const page = Number(url.searchParams.get('pageIndex'));
    if (refresh && page === 1) return { errorCode: 0, result: { examList: null } };
    return {
      errorCode: 0,
      result: {
        examList: [exam(page)],
        hasNextPage: true,
        pagination: { pageIndex: page + 1, actualPosition: page * 3 },
      },
    };
  });
  await provider.getExamList(session);
  refresh = true;
  await expect(provider.getExamList(session)).rejects.toThrow();
  await expect(provider.getExamList(session, { offset: 1 })).resolves.toHaveLength(1);
});

async function examId() {
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getUserExamList')
      ? {
          errorCode: 0,
          result: {
            examList: [exam(1)],
            hasNextPage: false,
            pagination: { pageIndex: 2, actualPosition: 0 },
          },
        }
      : undefined,
  );
  return (await provider.getExamList(session, { academicYear: years[1].code }))[0].id;
}
const sheetFixture = {
  showSingleTopicScore: true,
  sheetDatas: JSON.stringify({
    userAnswerRecordDTO: {
      answerRecordDetails: [{ topicNumber: 1, dispTitle: '1', score: 0, standardScore: 4 }],
    },
  }),
  sheetImages: JSON.stringify([
    'https://fictional-storage.example/page-1.png',
    'https://fictional-storage.example/page-2.png',
  ]),
};
const objectiveSheetFixture = {
  ...sheetFixture,
  sheetDatas: JSON.stringify({
    userAnswerRecordDTO: {
      answerRecordDetails: [
        {
          topicNumber: 1,
          dispTitle: '1',
          score: 0,
          standardScore: 4,
          answerType: 's01Text',
          answer: 'B',
        },
        { topicNumber: 2, dispTitle: '2', score: 2, standardScore: 6, answerType: 's02Image' },
      ],
    },
  }),
};
async function sheetSetup(handler?: Handler) {
  const encoded = await examId();
  const fixture = setup((url, init) => {
    const handled = handler?.(url, init);
    if (handled !== undefined) return handled;
    if (url.pathname.endsWith('/getReportMain'))
      return {
        errorCode: 0,
        result: {
          paperList: [
            { paperId: 'paper', subjectName: '虚构化学', userScore: 80, standardScore: 100 },
          ],
        },
      };
    if (url.pathname.endsWith('/checksheet/')) return { errorCode: 0, result: sheetFixture };
  });
  return { ...fixture, encoded, cached: await fixture.provider.getExamResult(session, encoded) };
}
const multiRegionFixture = {
  ...sheetFixture,
  sheetDatas: JSON.stringify({
    userAnswerRecordDTO: {
      answerRecordDetails: [
        { topicNumber: 1, dispTitle: '作文', score: 12, standardScore: 20, answerType: 's02Image' },
      ],
    },
    answerSheetLocationDTO: {
      comeFrom: 0,
      paperType: 'A3',
      pageSheets: [
        {
          pageIndex: 1,
          sections: [
            {
              type: 'AnswerQuestion',
              contents: {
                branch: [20, 140, 260].map((left) => ({
                  ixList: [1],
                  position: { left, top: 30, width: 100, height: 220 },
                })),
              },
            },
          ],
        },
      ],
    },
  }),
};
it('uses only main report metadata for cold v25 sheets and parses whole scans independently', async () => {
  const encoded = await examId();
  let sheetDatas = multiRegionFixture.sheetDatas;
  let sheetImages = JSON.parse(multiRegionFixture.sheetImages) as string[];
  const paperModules = ['completeReportMain_v2025', 'paperCheckSheet_v2025'];
  let switchStudentAfterMain = false;
  let switched = false;
  const { provider, transport } = setup((url) => {
    if (url.pathname.endsWith('/getUserInfo') && switched)
      return { errorCode: 0, result: { ...user, curChildId: 'other-student' } };
    if (url.pathname.endsWith('/getModules')) {
      const codes =
        url.searchParams.get('tag') === 'ZXB_REPORT_PAPER_V25'
          ? paperModules
          : ['completeReportMain_v2025', 'examLevelTrend_v2025', 'examSubjectBalance_v2025'];
      return { errorCode: 0, result: codes.map((code) => ({ code })) };
    }
    if (url.pathname.endsWith('/queryModuleIndicatorPermission'))
      return {
        errorCode: 0,
        result: {
          showScoreFlag: true,
          showLevelFlag: true,
          showScoreRateTrendFlag: true,
          myScoringRate: true,
        },
      };
    if (url.pathname.endsWith('/getReportMain')) {
      switched = switchStudentAfterMain;
      return {
        errorCode: 0,
        result: {
          paperList: ['paper', 'other-1', 'other-2'].map((paperId) => ({
            paperId,
            subjectName: '虚构化学',
            setLevel: true,
            showDownloadOriginalPaper: true,
            showKnowledge: false,
          })),
          totalScore: { tScore: 30, setLevel: true },
        },
      };
    }
    if (url.pathname.endsWith('/getCheckSheet'))
      return {
        errorCode: 0,
        result: {
          ...multiRegionFixture,
          sheetDatas,
          sheetImages,
          showSingleCorrectTag: true,
        },
      };
  });
  const paths = () =>
    transport.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').pop());
  const expectedPaths = [
    'getUserInfo',
    'getHostByBusinessId',
    'getModules',
    'queryModuleIndicatorPermission',
    'getReportMain',
    'getUserInfo',
    'queryModuleIndicatorPermission',
    'getModules',
    'getCheckSheet',
    'getUserInfo',
  ];
  const firstImages = await provider.getAnswerSheets!(session, encoded, 'paper');
  expect(firstImages.map(({ url }) => url)).toEqual(sheetImages);
  expect(paths()).toEqual(expectedPaths);

  transport.mockClear();
  await expect(
    provider.getQuestionAnswerSheets!(session, encoded, 'paper', '1'),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
  expect(paths()).toEqual(expectedPaths.slice(0, 8));

  paperModules.push('topicAnswerSituation_v2025');
  transport.mockClear();
  await expect(
    provider.getQuestionAnswerSheets!(session, encoded, 'paper', '1'),
  ).resolves.toHaveLength(3);
  expect(paths()).toEqual(expectedPaths);

  sheetDatas = '{broken';
  await expect(provider.getAnswerSheets!(session, encoded, 'paper')).resolves.toEqual(firstImages);
  await expect(
    provider.getQuestionAnswerSheets!(session, encoded, 'paper', '1'),
  ).rejects.toMatchObject({
    code: 'UNKNOWN',
  });
  sheetImages = ['file:///fictional'];
  await expect(provider.getAnswerSheets!(session, encoded, 'paper')).rejects.toMatchObject({
    code: 'RESTRICTED',
  });

  transport.mockClear();
  switchStudentAfterMain = true;
  await expect(provider.getAnswerSheets!(session, encoded, 'paper')).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
  expect(paths()).toEqual(expectedPaths.slice(0, 6));
});

it('loads every essay region through the web session and uses cached subject membership', async () => {
  const { provider, transport, encoded, cached } = await sheetSetup((url) =>
    url.pathname.endsWith('/checksheet/')
      ? { errorCode: 0, result: multiRegionFixture }
      : undefined,
  );
  const detail = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
  expect(detail.questions?.[0].providerContext?.answerImageAvailable).toBe('true');
  const signal = new AbortController().signal;
  const sheets = await provider.getQuestionAnswerSheets!(session, encoded, 'paper', '1', cached, {
    signal,
  });
  expect(sheets).toHaveLength(3);
  expect(
    sheets.every(
      (sheet) => sheet.url === 'https://fictional-storage.example/page-2.png' && !sheet.headers,
    ),
  ).toBe(true);
  expect(sheets.map((sheet) => sheet.region!.x)).toEqual([20 / 420, 140 / 420, 260 / 420]);
  expect(
    transport.mock.calls.filter(([url]) => String(url).includes('/getReportMain')),
  ).toHaveLength(1);
  await expect(
    provider.getQuestionAnswerSheets!(session, encoded, 'other-paper', '1', cached),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(
    provider.getQuestionAnswerSheets!(session, encoded, 'paper', 'missing', cached),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
it('reuses only the verified legacy route and identical regions, always rechecking access and URLs', async () => {
  let raw = { ...multiRegionFixture };
  let denied = false;
  const { provider, transport, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/'))
      return denied ? { errorCode: 40219 } : { errorCode: 0, result: raw };
  });
  const detail = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
  const preview = (cachedSubject = detail, current = session, reportId?: string) =>
    provider.getQuestionAnswerSheets!(current, encoded, 'paper', '1', cached, {
      cachedSubject,
      reportId,
    });
  const count = (path: string) =>
    transport.mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith(path)).length;
  const currentUrl = 'https://fictional-storage.example/current.png';
  raw.sheetImages = JSON.stringify(['https://fictional-storage.example/first.png', currentUrl]);
  detail.answerSheets![1].url = 'https://fictional.invalid/injected.png';
  transport.mockClear();
  const crypto = jest.requireMock<typeof import('expo-crypto')>('expo-crypto');
  const digest = jest.mocked(crypto.digestStringAsync).mockClear();
  const parse = jest.spyOn(JSON, 'parse');
  try {
    const pages = await preview();
    expect(pages.map((sheet) => sheet.url)).toEqual([currentUrl, currentUrl, currentUrl]);
    expect(digest).toHaveBeenCalledWith('SHA-256', expect.any(String));
    expect(parse).not.toHaveBeenCalledWith(raw.sheetDatas);
    expect(count('/getHostByBusinessId')).toBe(0);
    expect(count('/checksheet/')).toBe(1);
    expect(count('/getUserInfo')).toBe(2);
    pages[0].region!.x = 1;
    expect((await preview())[0].region!.x).toBeCloseTo(20 / 420);
    raw.sheetDatas = raw.sheetDatas.replace('"left":20', '"left":25');
    expect((await preview())[0].region!.x).toBeCloseTo(25 / 420);
    expect(parse).toHaveBeenCalledWith(raw.sheetDatas);
  } finally {
    parse.mockRestore();
    digest.mockClear();
  }
  raw = { ...multiRegionFixture, showSingleTopicScore: false };
  await expect(preview()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  denied = true;
  await expect(preview()).rejects.toMatchObject({ code: 'RESTRICTED' });
  expect(count('/getHostByBusinessId')).toBe(0);
  await expect(preview({ ...detail })).rejects.toMatchObject({ code: 'RESTRICTED' });
  const other = { ...session, accessToken: 'fictional-session-2' };
  await expect(preview(detail, other)).rejects.toMatchObject({ code: 'RESTRICTED' });
  await expect(preview(detail, session, 'other')).rejects.toMatchObject({ code: 'RESTRICTED' });
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_001);
  try {
    await expect(preview()).rejects.toMatchObject({ code: 'RESTRICTED' });
  } finally {
    clock.mockRestore();
  }
  expect(count('/getHostByBusinessId')).toBe(4);
});
it('rechecks modern permissions, modules, student and sheet even when the region index is fresh', async () => {
  let allow = true;
  let active = true;
  let switched = false;
  let changeOnRead = false;
  const { provider, transport, encoded, cached } = await sheetSetup((url) => {
    const path = url.pathname;
    if (path.endsWith('/getUserInfo') && switched)
      return { errorCode: 0, result: { ...user, curChildId: 'fictional-other' } };
    if (path.endsWith('/getModules')) {
      const modules = ['completeReportMain_v2025', 'topicAnswerSituation_v2025'];
      if (active) modules.push('paperCheckSheet_v2025');
      return { errorCode: 0, result: modules.map((code) => ({ code })) };
    }
    if (path.endsWith('/queryModuleIndicatorPermission'))
      return { errorCode: 0, result: { showScoreFlag: allow, showLevelFlag: true } };
    if (path.endsWith('/getReportMain'))
      return {
        errorCode: 0,
        result: {
          paperList: [
            {
              paperId: 'paper',
              subjectName: '虚构语文',
              setLevel: true,
              showDownloadOriginalPaper: true,
              showKnowledge: false,
            },
          ],
        },
      };
    if (path.endsWith('/getAnswerInfo'))
      return { errorCode: 0, result: { answerInfoDTOList: [{ topicNumber: 1, dispTitle: '1' }] } };
    if (path.endsWith('/getCheckSheet')) {
      switched = changeOnRead;
      return {
        errorCode: 0,
        result: {
          ...multiRegionFixture,
          sheetImages: JSON.parse(multiRegionFixture.sheetImages),
          showSingleCorrectTag: true,
        },
      };
    }
  });
  const cachedSubject = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
  const preview = () =>
    provider.getQuestionAnswerSheets!(session, encoded, 'paper', '1', cached, { cachedSubject });
  transport.mockClear();
  const parse = jest.spyOn(JSON, 'parse');
  try {
    await expect(preview()).resolves.toHaveLength(3);
    expect(parse).not.toHaveBeenCalledWith(multiRegionFixture.sheetDatas);
  } finally {
    parse.mockRestore();
  }
  expect(
    transport.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').pop()),
  ).toEqual([
    'getUserInfo',
    'queryModuleIndicatorPermission',
    'getModules',
    'getCheckSheet',
    'getUserInfo',
  ]);
  allow = false;
  await expect(preview()).rejects.toMatchObject({ code: 'RESTRICTED' });
  await expect(
    provider.getQuestionAnswerSheets!(session, encoded, 'paper', '1', cached),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
  allow = true;
  active = false;
  await expect(preview()).rejects.toMatchObject({ code: 'RESTRICTED' });
  active = true;
  changeOnRead = true;
  await expect(preview()).rejects.toMatchObject({ code: 'RESTRICTED' });
});
it('does not expose question regions when the current student changes during checksheet retrieval', async () => {
  let changed = false;
  const { provider, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/')) {
      changed = true;
      return { errorCode: 0, result: multiRegionFixture };
    }
    if (changed && url.pathname.endsWith('/getUserInfo'))
      return { errorCode: 0, result: { ...user, curChildId: 'other-student' } };
  });
  await expect(
    provider.getQuestionAnswerSheets!(session, encoded, 'paper', '1', cached),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
});
it('adds legacy report sections after checking the official report configuration', async () => {
  const { provider, transport, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/getLevelTrend'))
      return {
        errorCode: 0,
        result: {
          list: [
            {
              tag: { code: 'clazz' },
              dataList: [{ name: '虚构考试', level: 'B等', statTotalNum: 12 }],
            },
          ],
        },
      };
    if (url.pathname.endsWith('/getSubjectDiagnosis'))
      return { errorCode: 0, result: { tips: '虚构学科建议', list: [] } };
    if (url.pathname.endsWith('/getExamPointsAndScoringAbility'))
      return { errorCode: 0, result: { tip: '虚构知识点建议', dataList: [] } };
  });
  expect(cached.reportSections?.map((section) => section.id)).toEqual([
    'zhixue-trend',
    'zhixue-subject-diagnosis',
  ]);
  const detail = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
  expect(detail.questions).toHaveLength(1);
  expect(detail.reportSections?.map((section) => section.id)).toEqual([
    'zhixue-trend',
    'zhixue-knowledge',
  ]);
  const [input, init] = transport.mock.calls.find(([url]) =>
    String(url).includes('/paper/getLevelTrend'),
  )!;
  const url = new URL(String(input));
  expect(Object.fromEntries(url.searchParams)).toEqual({
    examId: 'fictional-exam-1',
    paperId: 'paper',
    pageIndex: '1',
    pageSize: '5',
    startSchoolYear: years[1].beginTime,
    endSchoolYear: years[1].endTime,
  });
  expect(new Headers(init!.headers).get('XToken')).toBe(token);
  expect(String(input)).not.toContain(token);
  expect(transport.mock.calls.some(([url]) => String(url).includes('getModules'))).toBe(true);
});
it('preserves subject reports when school checksheet access is closed', async () => {
  const { provider, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/')) return { errorCode: 40219 };
    if (url.pathname.endsWith('/getLevelTrend')) return { errorCode: 1111 };
    if (url.pathname.endsWith('/getSubjectDiagnosis')) return { errorCode: 40217 };
    if (url.pathname.endsWith('/getExamPointsAndScoringAbility'))
      return { errorCode: 0, result: { tip: '虚构知识点说明', dataList: [] } };
  });
  const detail = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
  expect(detail).toMatchObject({ score: 80, questions: [], questionNotice: expect.any(String) });
  expect(detail.reportSections).toHaveLength(1);
  expect(detail.reportSections![0].notes).toContain('虚构知识点说明');
});
it('does not return report sections if the current student changes during an optional request', async () => {
  let changed = false;
  const { provider } = setup((url) => {
    if (url.pathname.endsWith('/getUserInfo'))
      return { errorCode: 0, result: changed ? { ...user, curChildId: 'other-student' } : user };
    if (url.pathname.endsWith('/getReportMain')) return { errorCode: 0, result: { paperList: [] } };
    if (url.pathname.endsWith('/getLevelTrend')) {
      changed = true;
      return { errorCode: 0, result: { list: [] } };
    }
    if (url.pathname.endsWith('/getSubjectDiagnosis'))
      return { errorCode: 0, result: { tips: '虚构受保护说明', list: [] } };
  });
  await expect(provider.getExamResult(session, await examId())).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
});
it('loads historical question scores and all answer-sheet pages through the official exam route', async () => {
  const { provider, transport, encoded, cached } = await sheetSetup((url) =>
    url.pathname.endsWith('/getHostByBusinessId')
      ? { code: 200, data: { host: 'https://ali-bg.zhixue.com/' } }
      : undefined,
  );
  expect(provider.capabilities).toMatchObject({
    subjectDetails: true,
    questionScores: true,
    answerSheets: true,
  });
  const initial = transport.mock.calls.length;
  const detail = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
  const requests = transport.mock.calls.slice(initial).map(([input]) => new URL(String(input)));
  expect(requests.filter((url) => url.pathname.endsWith('/getHostByBusinessId'))).toHaveLength(1);
  expect(requests.find((url) => url.pathname.endsWith('/getLevelTrend'))?.origin).toBe(
    'https://ali-bg.zhixue.com',
  );
  expect(detail).toMatchObject({
    subject: '虚构化学',
    score: 80,
    maxScore: 100,
    questions: [{ label: '1', score: 0, maxScore: 4 }],
  });
  expect(detail.answerSheets).toHaveLength(2);
  expect(requests.filter((url) => url.pathname.endsWith('/checksheet/'))).toHaveLength(1);
  expect(await provider.getAnswerSheets!(session, encoded, 'paper', cached)).toEqual(
    detail.answerSheets,
  );
  const calls = transport.mock.calls.filter(([url]) => String(url).includes('/checksheet/'));
  expect(calls).toHaveLength(2);
  for (const [input, init] of calls) {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://ali-bg.zhixue.com');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      examId: 'fictional-exam-1',
      paperId: 'paper',
      startSchoolYear: years[1].beginTime,
      endSchoolYear: years[1].endTime,
    });
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
    expect(new Headers(init?.headers).get('XToken')).toBe(token);
  }
  expect(
    transport.mock.calls.filter(([url]) => String(url).includes('/getReportMain')),
  ).toHaveLength(1);
});
it.each(['[]', 'not-json', '["file:///private"]'])(
  'leaves independent sheet queries available for unusable legacy images %s',
  async (sheetImages) => {
    const { provider, encoded, cached } = await sheetSetup((url) =>
      url.pathname.endsWith('/checksheet/')
        ? { errorCode: 0, result: { ...sheetFixture, sheetImages } }
        : undefined,
    );
    const detail = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
    expect(detail.questions).toHaveLength(1);
    expect(detail.answerSheets).toBeUndefined();
  },
);
it('loads objective correct answers from the actual zxbReport endpoint and parses its JSON-string result', async () => {
  setDiagnosticDebugMode(true);
  const { provider, transport, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/'))
      return { errorCode: 0, result: objectiveSheetFixture };
    if (url.pathname === '/zxbReport/report/getPaperAnalysis')
      return {
        errorCode: 0,
        result: JSON.stringify({
          isForbidAnalysis: true,
          typeTopicAnalysis: [
            {
              topicAnalysisDTOs: [
                { topicNumber: 1, answerType: 's01Text', standardAnswer: 'A', userAnswer: 'B' },
              ],
            },
          ],
        }),
      };
  });
  const result = await provider.getSubjectDetail!(session, encoded, 'paper', cached);
  expect(result.questions).toMatchObject([
    { kind: 'objective', myAnswer: 'B', answer: 'A', score: 0 },
    { kind: 'subjective', score: 2 },
  ]);
  expect(result.questionNotice).toBeUndefined();
  expect(result.answerSheets?.map((page) => page.url)).toEqual(
    JSON.parse(objectiveSheetFixture.sheetImages),
  );
  const [input, init] = transport.mock.calls.find(([url]) =>
    String(url).includes('/getPaperAnalysis'),
  )!;
  const url = new URL(String(input));
  expect(url.origin).toBe(www);
  expect(Object.fromEntries(url.searchParams)).toEqual({
    examId: 'fictional-exam-1',
    paperId: 'paper',
  });
  expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
  expect(new Headers(init?.headers).get('XToken')).toBe(token);
  const diagnostic = diagnosticSnapshot().find(
    (event) => event.endpoint === 'zhixue/paper-analysis',
  );
  expect(diagnostic).toMatchObject({
    method: 'GET',
    status: 200,
    request: { url: String(input), headers: { xtoken: token, token } },
    response: { headers: { 'set-cookie': 'fictional-session=fictional-cookie; HttpOnly' } },
  });
  const body = JSON.parse(diagnostic!.response!.body!);
  expect(body).toMatchObject({ errorCode: 0, result: expect.any(String) });
  expect(JSON.parse(body.result)).toMatchObject({ typeTopicAnalysis: expect.any(Array) });
});
it('preserves scores and my answers if the correct-answer resource is unavailable', async () => {
  const { provider, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/'))
      return { errorCode: 0, result: objectiveSheetFixture };
    if (url.pathname.endsWith('/getPaperAnalysis')) return { errorCode: 40217 };
  });
  expect(await provider.getSubjectDetail!(session, encoded, 'paper', cached)).toMatchObject({
    score: 80,
    questions: [{ kind: 'objective', myAnswer: 'B' }, { kind: 'subjective' }],
    questionNotice: expect.stringContaining('选择题正确答案'),
  });
});
it('never hides expiry or a changed student during the separate correct-answer request', async () => {
  let changed = false;
  const { provider, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/'))
      return { errorCode: 0, result: objectiveSheetFixture };
    if (url.pathname.endsWith('/getPaperAnalysis')) {
      changed = true;
      return { errorCode: 0, result: JSON.stringify({ typeTopicAnalysis: [] }) };
    }
    if (changed && url.pathname.endsWith('/getUserInfo'))
      return { errorCode: 0, result: { ...user, curChildId: 'fictional-other-student' } };
  });
  await expect(provider.getSubjectDetail!(session, encoded, 'paper', cached)).rejects.toMatchObject(
    { code: 'RESTRICTED' },
  );
  const expired = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/'))
      return { errorCode: 0, result: objectiveSheetFixture };
    if (url.pathname.endsWith('/getPaperAnalysis')) return { errorCode: 3001 };
  });
  await expect(
    expired.provider.getSubjectDetail!(session, expired.encoded, 'paper', expired.cached),
  ).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
});
it('resolves subject membership without cache and ignores a cache for another exam', async () => {
  const { provider, encoded, cached, transport } = await sheetSetup();
  const routingRequests = () =>
    transport.mock.calls.filter(([url]) => String(url).includes('/getHostByBusinessId')).length;
  const initial = routingRequests();
  await expect(provider.getSubjectDetail!(session, encoded, 'paper')).resolves.toMatchObject({
    subjectId: 'paper',
  });
  expect(routingRequests()).toBe(initial + 1);
  await expect(
    provider.getAnswerSheets!(session, encoded, 'paper', {
      ...cached,
      examId: 'different-exam',
      subjects: [],
    }),
  ).resolves.toHaveLength(2);
  expect(routingRequests()).toBe(initial + 2);
  expect(
    transport.mock.calls.filter(([url]) => String(url).includes('/getReportMain')),
  ).toHaveLength(3);
  await expect(
    provider.getAnswerSheets!(session, encoded, 'other-paper', cached),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
it.each([
  [40216, 'RESTRICTED'],
  [40219, 'RESTRICTED'],
  [40218, 'NOT_FOUND'],
  [40220, 'NOT_FOUND'],
  [-1, 'NOT_FOUND'],
] as const)('keeps the subject score usable when checksheet returns %s', async (code, expected) => {
  const { provider, encoded, cached } = await sheetSetup((url) =>
    url.pathname.endsWith('/checksheet/') ? { errorCode: code } : undefined,
  );
  expect(await provider.getSubjectDetail!(session, encoded, 'paper', cached)).toMatchObject({
    score: 80,
    questions: [],
    questionNotice: expect.any(String),
  });
  await expect(provider.getAnswerSheets!(session, encoded, 'paper', cached)).rejects.toMatchObject({
    code: expected,
  });
});
it('rejects even a transient student change before prefilling legacy pages', async () => {
  let changed = false;
  const { provider, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/')) changed = true;
    if (changed && url.pathname.endsWith('/getUserInfo')) {
      changed = false;
      return { errorCode: 0, result: { ...user, curChildId: 'other-student' } };
    }
  });
  await expect(provider.getSubjectDetail!(session, encoded, 'paper', cached)).rejects.toMatchObject(
    { code: 'RESTRICTED' },
  );
});
it('does not hide expiry or return private content if the current student changes while fetching sheets', async () => {
  let changed = false;
  const { provider, encoded, cached } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/checksheet/')) {
      changed = true;
      return { errorCode: 0, result: sheetFixture };
    }
    if (changed && url.pathname.endsWith('/getUserInfo'))
      return { errorCode: 0, result: { ...user, curChildId: 'other-student' } };
  });
  await expect(provider.getAnswerSheets!(session, encoded, 'paper', cached)).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
  const expired = await sheetSetup((url) =>
    url.pathname.endsWith('/checksheet/') ? { errorCode: 3001 } : undefined,
  );
  await expect(
    expired.provider.getSubjectDetail!(session, expired.encoded, 'paper', expired.cached),
  ).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
});
it('rejects a different-student exam and revoked sessions before fetching checksheets', async () => {
  const { provider, encoded, cached, transport } = await sheetSetup();
  const other = `zx1.${bytesToBase64(utf8ToBytes(JSON.stringify({ v: 1, examId: 'fictional-exam-1', studentId: 'other-student', start: years[1].beginTime, end: years[1].endTime })))}`;
  await expect(provider.getAnswerSheets!(session, other, 'paper', cached)).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
  await provider.logout(session);
  await expect(provider.getSubjectDetail!(session, encoded, 'paper', cached)).rejects.toMatchObject(
    { code: 'SESSION_EXPIRED' },
  );
  expect(transport.mock.calls.some(([url]) => String(url).includes('/checksheet/'))).toBe(false);
});
it('uses the only paper as the exam summary after provider restart and keeps both raw/scaled full-score bases', async () => {
  const encoded = await examId();
  const main = {
    paperList: [
      {
        paperId: 'paper',
        subjectName: '虚构化学',
        hasAssignScore: true,
        userScore: 80,
        preAssignScore: 40,
        standardScore: 70,
        assignStandardScore: 100,
      },
    ],
    title: '虚构单科考试',
  };
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getReportMain') ? { errorCode: 0, result: main } : undefined,
  );
  const value = await provider.getExamResult(session, encoded);
  expect(value).toMatchObject({
    totalScore: 80,
    maxTotalScore: 100,
    originalTotalScore: 40,
    originalMaxTotalScore: 70,
    examName: '考试报告',
    examNameIsFallback: true,
  });
  expect(value.subjects[0]).toMatchObject({
    score: 80,
    maxScore: 100,
    providerContext: { originalScore: '40', scaledScore: '80' },
  });
  expect(value.ranking).toBeUndefined();
});
it('does not sum multiple papers when the official total is absent', async () => {
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getReportMain')
      ? {
          errorCode: 0,
          result: {
            title: '学情报告',
            paperList: [
              { paperId: 'p1', subjectName: '虚构化学', userScore: 80 },
              { paperId: 'p2', subjectName: '虚构数学', userScore: 90 },
            ],
          },
        }
      : undefined,
  );
  const result = await provider.getExamResult(session, await examId());
  expect(result.totalScore).toBeUndefined();
  expect(result.examNameIsFallback).toBe(true);
  expect(result.examName).not.toBe('学情报告');
});
it.each([
  [
    { userScore: 0, standardScore: 100, userLevel: 'A' },
    { totalScore: 0, maxTotalScore: 100, grade: 'A' },
  ],
  [{ userLevel: 'B' }, { totalScore: undefined, maxTotalScore: undefined, grade: 'B' }],
] as const)('preserves zero or grade-only single-paper summaries', async (paper, expected) => {
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getReportMain')
      ? {
          errorCode: 0,
          result: {
            paperList: [{ paperId: 'p1', subjectName: '虚构化学', ...paper }],
          },
        }
      : undefined,
  );
  expect(await provider.getExamResult(session, await examId())).toMatchObject(expected);
});
it('keeps the official total and true exam name authoritative even for a single-paper exam', async () => {
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getReportMain')
      ? {
          errorCode: 0,
          result: {
            title: '学情报告',
            paperList: [
              { paperId: 'p1', subjectName: '虚构化学', userScore: 80, standardScore: 100 },
            ],
            totalScore: { examName: '虚构真实考试名称', userScore: 70, standardScore: 90 },
          },
        }
      : undefined,
  );
  const result = await provider.getExamResult(session, await examId());
  expect(result).toMatchObject({ examName: '虚构真实考试名称', totalScore: 70, maxTotalScore: 90 });
  expect(result.examNameIsFallback).toBeUndefined();
});
it('preserves zero, missing scores and explicit total with independent full-score bases', async () => {
  const encoded = await examId();
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getReportMain')
      ? {
          errorCode: 0,
          result: {
            paperList: [
              { paperId: 'zero', subjectName: '虚构数学', userScore: 0, standardScore: 150 },
              { paperId: 'missing', subjectName: '虚构英语', userScore: '--' },
            ],
            totalScore: {
              examName: '虚构总分考试',
              hasAssignScore: true,
              userScore: 100,
              preAssignScore: 70,
              standardScore: 200,
              assignStandardScore: 250,
            },
          },
        }
      : undefined,
  );
  const value = await provider.getExamResult(session, encoded);
  expect(value).toMatchObject({
    totalScore: 100,
    originalTotalScore: 70,
    maxTotalScore: 250,
    originalMaxTotalScore: 200,
  });
  expect(value.subjects[0].score).toBe(0);
  expect(value.subjects[1].score).toBeUndefined();
  expect(value.subjects[1].status).toBeUndefined();
});
it('rejects a server-side student change before querying reports', async () => {
  const { provider, transport } = setup((url) =>
    url.pathname.endsWith('/getUserInfo')
      ? { errorCode: 0, result: { ...user, curChildId: 'other' } }
      : undefined,
  );
  await expect(provider.getExamResult(session, await examId())).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
  expect(transport.mock.calls.some(([url]) => String(url).includes('getReportMain'))).toBe(false);
});
it('does not return exam content if the official current student changed while reading it', async () => {
  let calls = 0;
  const { provider } = setup((url) => {
    if (url.pathname.endsWith('/getUserInfo'))
      return { errorCode: 0, result: ++calls === 1 ? user : { ...user, curChildId: 'changed' } };
    if (url.pathname.endsWith('/getUserExamList'))
      return {
        errorCode: 0,
        result: {
          examList: [exam(1)],
          hasNextPage: false,
          pagination: { pageIndex: 2, actualPosition: 0 },
        },
      };
  });
  await expect(provider.getExamList(session)).rejects.toMatchObject({ code: 'RESTRICTED' });
});
it('does not clear another token session pagination on local logout', async () => {
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getUserExamList')
      ? {
          errorCode: 0,
          result: {
            examList: [exam(Number(url.searchParams.get('pageIndex')))],
            hasNextPage: true,
            pagination: {
              pageIndex: Number(url.searchParams.get('pageIndex')) + 1,
              actualPosition: 3,
            },
          },
        }
      : undefined,
  );
  const other = { ...session, accessToken: 'fictional-other-token' };
  await provider.getExamList(session);
  await provider.getExamList(other);
  await provider.logout(session);
  await expect(provider.getExamList(other, { offset: 1 })).resolves.toHaveLength(1);
});
it('distinguishes empty lists, expiry, content absence and schema errors', async () => {
  const { provider } = setup((url) =>
    url.pathname.endsWith('/getUserExamList')
      ? {
          errorCode: 0,
          result: {
            examList: [],
            hasNextPage: false,
            pagination: { pageIndex: 2, actualPosition: 0 },
          },
        }
      : undefined,
  );
  expect(await provider.getExamList(session)).toEqual([]);
  for (const [code, expected] of [
    [3001, 'SESSION_EXPIRED'],
    [40217, 'NOT_FOUND'],
    [9999, 'UNKNOWN'],
  ] as const) {
    const fixture = setup(() => ({ errorCode: code }));
    await expect(fixture.provider.getProfile(session)).rejects.toMatchObject({ code: expected });
  }
  await expect(
    setup(() => ({ unexpected: true })).provider.getProfile(session),
  ).rejects.toMatchObject({ code: 'UNKNOWN' });
});
it('limits official time calibration to one retry and records the two safe business error codes', async () => {
  setDiagnosticDebugMode(true);
  const { provider, transport } = setup(() => ({
    errorCode: 9801,
    result: [{ systime: String(Date.now()) }],
  }));
  await expect(provider.getProfile(session)).rejects.toThrow('时间校准失败');
  expect(transport).toHaveBeenCalledTimes(2);
  const diagnostics = diagnosticSnapshot();
  const responses = diagnostics.filter((event) => event.outcome === 'response');
  expect(responses).toHaveLength(2);
  for (const response of responses) {
    expect(response.request?.headers).toMatchObject({ xtoken: token, token });
    expect(JSON.parse(response.response!.body!)).toMatchObject({ errorCode: 9801 });
  }
  expect(
    diagnostics.filter((event) => event.outcome === 'business-error').map((event) => event.code),
  ).toEqual([9801, 9801]);
});
it('automatically opens the report after reading the parent student, then emits only its explicit payload', () => {
  const local = new Map([['xToken', token]]);
  const storage = new Map<string, string>();
  const postMessage = jest.fn();
  let tick = () => {};
  const window = {
    top: undefined as unknown,
    currentChild: {
      id: user.curChildId,
      name: payload.student.name,
      school: { schoolName: payload.student.schoolName },
    },
    ReactNativeWebView: { postMessage },
    addEventListener: jest.fn(),
  };
  window.top = window;
  const location = { pathname: '/container/container/parent/index/', replace: jest.fn() };
  const environment = {
    window,
    location,
    localStorage: { getItem: (key: string) => local.get(key) },
    sessionStorage: {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    setInterval: (callback: () => void) => {
      tick = callback;
    },
    clearInterval: jest.fn(),
  };
  runInNewContext(zhixueLoginScript('fictional-attempt'), environment);
  tick();
  expect(postMessage).not.toHaveBeenCalled();
  expect(location.replace).toHaveBeenCalledTimes(1);
  expect(location.replace).toHaveBeenCalledWith(
    '/activitystudy/web-report/index.html?from=web-container_top#/',
  );
  location.pathname = '/activitystudy/web-report/index.html';
  tick();
  tick();
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
    kind: 'official-session',
    attemptId: 'fictional-attempt',
    payload: { ...payload, userType: 'PARENT' },
  });
});
it.each(['/login.html', '/mobile_download.html', '/activitystudy/web-report/index.html'])(
  'does not collect a student from %s or reuse a token without a parent snapshot',
  (pathname) => {
    const postMessage = jest.fn();
    const replace = jest.fn();
    const setItem = jest.fn();
    const window = {
      top: undefined as unknown,
      currentChild: { id: user.curChildId, name: payload.student.name },
      ReactNativeWebView: { postMessage },
      addEventListener: jest.fn(),
    };
    window.top = window;
    runInNewContext(zhixueLoginScript('fictional-attempt'), {
      window,
      location: { pathname, replace },
      localStorage: { getItem: () => 'fictional-stale-token' },
      sessionStorage: { getItem: () => null, setItem },
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
    });
    expect(replace).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  },
);
it('waits for student metadata before automatically continuing from the parent page', () => {
  const replace = jest.fn();
  let tick = () => {};
  const window = {
    top: undefined as unknown,
    currentChild: undefined as unknown,
    addEventListener: jest.fn(),
  };
  window.top = window;
  const setItem = jest.fn();
  runInNewContext(zhixueLoginScript('fictional-attempt'), {
    window,
    location: { pathname: '/container/container/parent/index/', replace },
    sessionStorage: { setItem },
    setInterval: (callback: () => void) => {
      tick = callback;
    },
    clearInterval: jest.fn(),
  });
  expect(replace).not.toHaveBeenCalled();
  window.currentChild = { id: user.curChildId, name: '' };
  tick();
  expect(replace).not.toHaveBeenCalled();
  window.currentChild = { id: user.curChildId, name: payload.student.name };
  tick();
  tick();
  expect(setItem).toHaveBeenCalledWith(
    'magicmirror.zhixue.login.fictional-attempt',
    JSON.stringify({
      student: { id: user.curChildId, name: payload.student.name },
      userType: 'PARENT',
    }),
  );
  expect(replace).toHaveBeenCalledTimes(1);
});
it('bridges the student homepage using the logged-in student, not a child or masked report name', () => {
  const storage = new Map<string, string>();
  const postMessage = jest.fn();
  const replace = jest.fn();
  let tick = () => {};
  const window = {
    top: undefined as unknown,
    currentUser: {
      id: 'fictional-self',
      name: '虚构本人',
      role: 'student',
      loginName: 'fictional-login',
    },
    currentChild: { id: 'stale-child', name: '虚构旧学生' },
    ReactNativeWebView: { postMessage },
    addEventListener: jest.fn(),
  };
  window.top = window;
  const location = { pathname: '/container/container/student/index/', replace };
  runInNewContext(zhixueLoginScript('fictional-student-attempt'), {
    window,
    location,
    sessionStorage: {
      setItem: (key: string, value: string) => storage.set(key, value),
      getItem: (key: string) => storage.get(key),
    },
    localStorage: { getItem: () => token },
    setInterval: (callback: () => void) => {
      tick = callback;
    },
    clearInterval: jest.fn(),
  });
  expect(replace).toHaveBeenCalledTimes(1);
  expect(postMessage).not.toHaveBeenCalled();
  location.pathname = '/activitystudy/web-report/index.html';
  tick();
  tick();
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
    kind: 'official-session',
    attemptId: 'fictional-student-attempt',
    payload: {
      token,
      userType: 'STUDENT',
      accountId: 'fictional-self',
      student: { id: 'fictional-self', name: '虚构本人' },
    },
  });
});
it('reports the archive tier and submits restore as a form-encoded POST', async () => {
  let canRestore = true;
  let restoring = false;
  let remainingSeconds: number | undefined;
  const { provider, transport, encoded } = await sheetSetup((url) => {
    if (url.pathname.endsWith('/canRestoreArchiveImages'))
      return { errorCode: 0, result: { canRestore } };
    if (url.pathname.endsWith('/getArchiveImageRestoreStatus'))
      return {
        errorCode: 0,
        result: {
          restoring,
          ...(remainingSeconds !== undefined ? { remainingSeconds } : {}),
        },
      };
    if (url.pathname.endsWith('/restoreArchiveImages')) return { errorCode: 0, result: null };
  });
  transport.mockClear();
  await expect(provider.getSheetArchiveState!(session, encoded, 'paper')).resolves.toEqual({
    tier: 'cold',
    restoring: false,
  });
  restoring = true;
  remainingSeconds = 19767;
  await expect(provider.getSheetArchiveState!(session, encoded, 'paper')).resolves.toEqual({
    tier: 'cold',
    restoring: true,
    remainingSeconds: 19767,
  });
  canRestore = false;
  const statusCalls = () =>
    transport.mock.calls.filter(([url]) => String(url).endsWith('/getArchiveImageRestoreStatus'))
      .length;
  const before = statusCalls();
  await expect(provider.getSheetArchiveState!(session, encoded, 'paper')).resolves.toEqual({
    tier: 'deep',
    restoring: false,
  });
  expect(statusCalls()).toBe(before);
  await provider.restoreSheetArchive!(session, encoded, 'paper');
  const call = transport.mock.calls.find(([url]) => String(url).endsWith('/restoreArchiveImages'));
  expect(call).toBeDefined();
  const [input, init] = call!;
  const url = new URL(String(input));
  expect(url.origin).toBe('https://ali-bg.zhixue.com');
  expect(url.search).toBe('');
  expect(init?.method).toBe('POST');
  const headers = new Headers(init?.headers);
  expect(headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
  expect(headers.get('sucUserToken')).toBe(token);
  expect(init?.body).toBe(
    new URLSearchParams({ source: 'EXAM', topicSetId: 'paper', token }).toString(),
  );
  const paths = transport.mock.calls.map(([input]) => new URL(String(input)).pathname);
  expect(paths.some((path) => path.endsWith('/getReportMain'))).toBe(true);
  expect(
    paths.filter((path) => /rulesAndCopywriter|LevelTrend|SubjectDiagnosis/.test(path)),
  ).toEqual([]);
  transport.mockClear();
  await expect(
    provider.getSheetArchiveState!(session, encoded, 'other-paper'),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  await expect(
    provider.restoreSheetArchive!(session, encoded, 'other-paper'),
  ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  expect(transport.mock.calls.some(([input]) => String(input).includes('/fileCommon/'))).toBe(
    false,
  );
});
it.each([
  ['/container/container/student/index/', 'parent', '虚构姓名'],
  ['/container/container/student/index/', 'student', ''],
  ['/container/container/parent/index/', 'student', '虚构姓名'],
])(
  'does not infer an identity from an incompatible homepage %s / %s / %s',
  (pathname, role, name) => {
    const replace = jest.fn();
    const setItem = jest.fn();
    const window = {
      top: undefined as unknown,
      currentUser: { id: 'fictional-self', role, name },
      currentChild: { id: 'fictional-child', name: '虚构孩子' },
      addEventListener: jest.fn(),
    };
    window.top = window;
    runInNewContext(zhixueLoginScript('fictional-attempt'), {
      window,
      location: { pathname, replace },
      sessionStorage: { setItem },
      setInterval: jest.fn(),
      clearInterval: jest.fn(),
    });
    expect(replace).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  },
);
