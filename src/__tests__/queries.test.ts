import { QueryClient } from '@tanstack/react-query';
import { createAccountQueryCache } from '@/src/services/query-cache';
import {
  accountQueryKeys,
  answerSheetsQueryOptions,
  examResultQueryOptions,
  paperImagesQueryOptions,
  restoreSheetArchive,
  subjectQueryOptions,
  subjectStatisticsQueryOptions,
} from '@/src/services/queries';
import { withAccount } from '@/src/services/accounts';
import {
  ProviderError,
  type AuthSession,
  type ExamResult,
  type SubjectDetail,
} from '@/src/domain/models';
import type { ScoreProvider } from '@/src/providers/types';

jest.mock('@/src/services/accounts', () => ({ withAccount: jest.fn() }));

it('科目详情和统计在冷缓存下共享同一份成绩请求', async () => {
  const client = new QueryClient();
  const getExamResult = jest.fn(async () => result);
  const getSubjectStatistics = jest.fn(async () => []);
  const provider = { getExamResult, getSubjectStatistics } as unknown as ScoreProvider;
  jest
    .mocked(withAccount)
    .mockImplementation(async (_id, operation) => operation(provider, session));
  await Promise.all([
    client.fetchQuery(subjectQueryOptions(client, 'a', 'r', 'exam', 'chem')),
    client.fetchQuery(subjectStatisticsQueryOptions(client, 'a', 'r', 'exam', 'chem', true)),
  ]);
  expect(getExamResult).toHaveBeenCalledTimes(1);
  expect(getSubjectStatistics).toHaveBeenCalledWith(
    session,
    'exam',
    'chem',
    result,
    expect.anything(),
  );
  client.clear();
});

it('共享成绩失败只在内层重试，单科自身的网络失败仍可重试', async () => {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        retry: (count, error) => count < 1 && error instanceof ProviderError && error.retryable,
        retryDelay: 0,
      },
    },
  });
  const offline = new ProviderError('NETWORK', '虚构网络错误', true);
  const getExamResult = jest.fn().mockRejectedValue(offline);
  const getSubjectDetail = jest.fn().mockRejectedValueOnce(offline).mockResolvedValue({
    subjectId: 'chem',
    subject: '化学',
  });
  const provider = { getExamResult, getSubjectDetail } as unknown as ScoreProvider;
  jest.mocked(withAccount).mockImplementation(async (_id, op) => op(provider, session));
  const detail = subjectQueryOptions(client, 'a', 'r', 'exam', 'chem');
  const stats = subjectStatisticsQueryOptions(client, 'a', 'r', 'exam', 'chem', true);
  try {
    await Promise.all([
      expect(client.fetchQuery(detail)).rejects.toMatchObject({ code: 'NETWORK' }),
      expect(client.fetchQuery(stats)).rejects.toMatchObject({ code: 'NETWORK' }),
    ]);
    expect(getExamResult).toHaveBeenCalledTimes(2);
    expect(offline.retryable).toBe(true);
    expect(getSubjectDetail).not.toHaveBeenCalled();
    getExamResult.mockResolvedValue(result);
    await expect(client.fetchQuery(detail)).resolves.toMatchObject({ subjectId: 'chem' });
    expect(getExamResult).toHaveBeenCalledTimes(3);
    expect(getSubjectDetail).toHaveBeenCalledTimes(2);
  } finally {
    client.clear();
  }
});

const session: AuthSession = {
  providerId: 'fictional',
  accountId: 'fictional',
  accessToken: 'fictional-token',
};
const result: ExamResult = {
  examId: 'exam',
  examName: '虚构考试',
  subjects: [{ id: 'chem', subject: '化学' }],
};

it.each(['RESTRICTED', 'SESSION_EXPIRED', 'INVALID_CREDENTIALS'] as const)(
  '权限错误 %s 清除成绩和逐题图片，后续断网不能恢复旧数据',
  async (code) => {
    const client = new QueryClient({ queryCache: createAccountQueryCache() });
    for (const queryKey of [
      accountQueryKeys.result('a', 'r', 'exam'),
      accountQueryKeys.subject('a', 'r', 'exam', 'chem'),
      ['account', 'a', 'r', 'question-images', 'exam', 'chem', undefined, '1', 'student'],
    ]) {
      const offline = new ProviderError('NETWORK', 'offline');
      const denied = new ProviderError(code, 'denied');
      const queryFn = jest
        .fn()
        .mockResolvedValueOnce(65)
        .mockRejectedValueOnce(offline)
        .mockRejectedValueOnce(denied)
        .mockRejectedValueOnce(offline)
        .mockResolvedValueOnce(80);
      const refresh = () => client.fetchQuery({ queryKey, queryFn, staleTime: 0 });
      await refresh();
      await expect(refresh()).rejects.toBe(offline);
      expect(client.getQueryData(queryKey)).toBe(65);
      await expect(refresh()).rejects.toBe(denied);
      expect(client.getQueryState(queryKey)?.error).toBe(denied);
      await expect(refresh()).rejects.toBe(offline);
      expect(client.getQueryData(queryKey)).toBeUndefined();
      await refresh();
      expect(client.getQueryData(queryKey)).toBe(80);
    }
    client.clear();
  },
);

it('binds an archive write to the original account revision and does not replay session-expired writes', async () => {
  const cause = new ProviderError('SESSION_EXPIRED', '虚构会话失效');
  const send = jest.fn().mockRejectedValueOnce(cause).mockResolvedValue(undefined);
  const provider = { restoreSheetArchive: send } as unknown as ScoreProvider;
  jest.mocked(withAccount).mockImplementation(async (_id, operation) => {
    try {
      return await operation(provider, session);
    } catch (error) {
      if (!(error instanceof ProviderError) || error.code !== 'SESSION_EXPIRED') throw error;
      return operation(provider, session);
    }
  });
  await expect(
    restoreSheetArchive({
      accountId: 'account',
      revision: 'r1',
      examId: 'exam',
      subjectId: 'chem',
    }),
  ).rejects.toBe(cause);
  expect(withAccount).toHaveBeenLastCalledWith('account', expect.any(Function), undefined, 'r1');
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(session, 'exam', 'chem', { signal: undefined });
});

it('复用已解析的默认报告，同时隔离其他报告和账号版本', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: false } },
  });
  const getExamResult = jest.fn<
    ReturnType<ScoreProvider['getExamResult']>,
    Parameters<ScoreProvider['getExamResult']>
  >(async (_session, _examId, options) => ({
    ...result,
    resolvedReportId: options?.reportId ?? 'primary',
  }));
  const provider = { getExamResult } as unknown as ScoreProvider;
  jest
    .mocked(withAccount)
    .mockImplementation(async (_id, operation) => operation(provider, session));
  try {
    await client.fetchQuery(examResultQueryOptions('account', 'r1', 'exam'));
    const detail = await client.fetchQuery(
      subjectQueryOptions(client, 'account', 'r1', 'exam', 'chem', undefined, 'primary'),
    );
    expect(detail.subjectId).toBe('chem');
    expect(getExamResult).toHaveBeenCalledTimes(1);
    await client.fetchQuery(examResultQueryOptions('account', 'r1', 'exam', 'other'));
    await client.fetchQuery(examResultQueryOptions('account', 'r2', 'exam', 'primary'));
    expect(getExamResult.mock.calls.map(([, , options]) => options?.reportId)).toEqual([
      undefined,
      'other',
      'primary',
    ]);
  } finally {
    client.clear();
  }
});

it('默认报告到达时保留期间已完成的显式报告查询', async () => {
  const client = new QueryClient();
  let finishDefault!: (value: ExamResult) => void;
  const pending = new Promise<ExamResult>((resolve) => {
    finishDefault = resolve;
  });
  const explicitResult = { ...result, totalScore: 89, resolvedReportId: 'primary' };
  const getExamResult: ScoreProvider['getExamResult'] = async (_session, _examId, options) =>
    options?.reportId ? explicitResult : pending;
  const provider = { getExamResult } as ScoreProvider;
  jest
    .mocked(withAccount)
    .mockImplementation(async (_id, operation) => operation(provider, session));
  try {
    const defaultRequest = client.fetchQuery(examResultQueryOptions('account', 'r1', 'exam'));
    const explicit = examResultQueryOptions('account', 'r1', 'exam', 'primary');
    await client.fetchQuery(explicit);
    finishDefault({ ...explicitResult, totalScore: 85 });
    await defaultRequest;
    expect(client.getQueryData(explicit.queryKey)).toEqual(explicitResult);
  } finally {
    client.clear();
  }
});

it('无独立单科接口时把赋分及原始分传递至科目详情', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const subject = {
    subject: '化学',
    score: 65,
    maxScore: 100,
    grade: 'B4',
    providerContext: { originalScore: '20', scaledScore: '65', gradePercentile: '36-43%' },
  };
  const provider = {
    getExamResult: async () => ({ ...result, subjects: [subject] }),
  } as unknown as ScoreProvider;
  jest
    .mocked(withAccount)
    .mockImplementation(async (_id, operation) => operation(provider, session));
  try {
    expect(
      await client.fetchQuery(subjectQueryOptions(client, 'account', 'r1', 'exam', '化学')),
    ).toEqual({ subjectId: '化学', ...subject });
  } finally {
    client.clear();
  }
});

it.each([false, true])(
  '单科详情未带答题卡时，保留独立查询和已有缓存（已有缓存=%s）',
  async (cached) => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 60_000, retry: false } },
    });
    const sheets = [
      { subject: '化学', subjectId: 'chem', url: 'https://example.invalid/fictional.png' },
    ];
    const getAnswerSheets = jest.fn(async () => sheets);
    const provider = {
      getExamResult: async () => result,
      getSubjectDetail: async (): Promise<SubjectDetail> => ({
        subjectId: 'chem',
        subject: '化学',
      }),
      getAnswerSheets,
    } as unknown as ScoreProvider;
    jest
      .mocked(withAccount)
      .mockImplementation(async (_id, operation) => operation(provider, session));
    const key = accountQueryKeys.sheets('account', 'r1', 'exam', 'chem');
    try {
      if (cached) client.setQueryData(key, sheets);
      await client.fetchQuery(subjectQueryOptions(client, 'account', 'r1', 'exam', 'chem'));
      expect(client.getQueryData(key)).toEqual(cached ? sheets : undefined);
      expect(
        await client.fetchQuery(answerSheetsQueryOptions(client, 'account', 'r1', 'exam', 'chem')),
      ).toEqual(sheets);
      expect(getAnswerSheets).toHaveBeenCalledTimes(cached ? 0 : 1);
      if (!cached)
        expect(getAnswerSheets).toHaveBeenCalledWith(
          session,
          'exam',
          'chem',
          result,
          expect.any(Object),
        );
    } finally {
      client.clear();
    }
  },
);

it('在冷缓存中保留 Provider 的科目归属核验，不依赖全科查询成功', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const sheets = [{ subject: '化学', subjectId: 'chem', url: 'https://example.invalid/paper.png' }];
  const verifyPaper = jest.fn(async () => sheets);
  const getExamResult = jest.fn(async () => {
    throw new Error('虚构总览接口故障');
  });
  const provider = {
    getExamResult,
    verifyPaper,
    async getPaperImages(
      this: { verifyPaper: typeof verifyPaper },
      _session: AuthSession,
      _examId: string,
      _subjectId: string,
      cachedResult?: ExamResult,
    ) {
      expect(cachedResult).toBeUndefined();
      return this.verifyPaper();
    },
  } as unknown as ScoreProvider;
  jest
    .mocked(withAccount)
    .mockImplementation(async (_id, operation) => operation(provider, session));
  try {
    await expect(
      client.fetchQuery(paperImagesQueryOptions(client, 'account', 'r1', 'exam', 'chem')),
    ).resolves.toEqual(sheets);
    expect(verifyPaper).toHaveBeenCalledTimes(1);
    expect(getExamResult).not.toHaveBeenCalled();
  } finally {
    client.clear();
  }
});
