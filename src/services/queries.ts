import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { ProviderError } from '@/src/domain/models';
import type {
  AnswerSheet,
  AuthSession,
  EssayDetail,
  ExamResult,
  SheetArchiveState,
  StudentProfile,
  SubjectDetail,
  SubjectStatistic,
} from '@/src/domain/models';
import type { ProviderRequestOptions, ScoreProvider } from '@/src/providers/types';
import { withAccount } from './accounts';
import { throwIfAborted } from './http';

export const accountQueryKeys = {
  profiles: (accountId?: string, revision?: string) =>
    ['account', accountId, revision, 'profiles'] as const,
  exams: (accountId?: string, revision?: string) =>
    ['account', accountId, revision, 'exams'] as const,
  result: (accountId: string, revision: string | undefined, examId: string, reportId?: string) =>
    ['account', accountId, revision, 'result', examId, reportId] as const,
  subject: (
    accountId: string,
    revision: string | undefined,
    examId: string,
    subjectId: string,
    reportId?: string,
  ) => ['account', accountId, revision, 'subject', examId, subjectId, reportId] as const,
  sheets: (
    accountId: string,
    revision: string | undefined,
    examId: string,
    subjectId?: string,
    reportId?: string,
  ) => ['account', accountId, revision, 'sheets', examId, subjectId, reportId] as const,
  sheetArchive: (
    accountId: string,
    revision: string | undefined,
    examId: string,
    subjectId: string,
  ) => ['account', accountId, revision, 'sheet-archive', examId, subjectId] as const,
  watermarkedSheets: (
    accountId: string,
    revision: string | undefined,
    examId: string,
    subjectId: string,
    reportId?: string,
  ) => ['account', accountId, revision, 'watermarked-sheets', examId, subjectId, reportId] as const,
  papers: (
    accountId: string,
    revision: string | undefined,
    examId: string,
    subjectId: string,
    reportId?: string,
  ) => ['account', accountId, revision, 'papers', examId, subjectId, reportId] as const,
  essay: (
    accountId: string,
    revision: string | undefined,
    examId: string,
    subjectId: string,
    reportId?: string,
  ) => ['account', accountId, revision, 'essay', examId, subjectId, reportId] as const,
  subjectStatistics: (
    accountId: string,
    revision: string | undefined,
    examId: string,
    subjectId: string,
    reportId?: string,
  ) => ['account', accountId, revision, 'subject-statistics', examId, subjectId, reportId] as const,
  unclaimedExams: (accountId?: string, revision?: string) =>
    ['account', accountId, revision, 'unclaimed-exams'] as const,
};

export function academicYearsQueryOptions(
  accountId: string,
  revision: string | undefined,
  supported: boolean,
) {
  return queryOptions({
    queryKey: ['account', accountId, revision, 'academic-years'] as const,
    enabled: !!revision && supported,
    queryFn: ({ signal }) =>
      withAccount(
        accountId,
        (provider, session, requestSignal) =>
          provider.getAcademicYears
            ? provider.getAcademicYears(session, { signal: requestSignal })
            : Promise.resolve([]),
        signal,
        revision,
      ),
  });
}

export function profilesQueryOptions(accountId: string, revision: string | undefined) {
  return queryOptions({
    queryKey: accountQueryKeys.profiles(accountId, revision),
    enabled: !!revision,
    queryFn: ({ signal }): Promise<StudentProfile[]> =>
      withAccount(
        accountId,
        (provider, session, requestSignal) =>
          provider.getProfiles
            ? provider.getProfiles(session, { signal: requestSignal })
            : provider.getProfile(session, { signal: requestSignal }).then((profile) => [profile]),
        signal,
        revision,
      ),
  });
}

export function examResultQueryOptions(
  accountId: string,
  revision: string | undefined,
  examId: string,
  reportId?: string,
) {
  return queryOptions({
    queryKey: accountQueryKeys.result(accountId, revision, examId, reportId),
    enabled: !!revision,
    queryFn: async ({ client, signal }) => {
      const startedAt = Date.now();
      const result = await withAccount(
        accountId,
        (provider, session, requestSignal) =>
          provider.getExamResult(session, examId, { signal: requestSignal, reportId }),
        signal,
        revision,
      );
      throwIfAborted(signal);
      if (
        revision &&
        reportId === undefined &&
        result.examId === examId &&
        result.resolvedReportId
      ) {
        const key = accountQueryKeys.result(accountId, revision, examId, result.resolvedReportId);
        const explicit = client.getQueryState(key);
        // Keep explicit refreshes and results obtained while the default request was in flight.
        if (
          !explicit ||
          (explicit.fetchStatus === 'idle' &&
            !explicit.isInvalidated &&
            explicit.status !== 'error' &&
            explicit.dataUpdatedAt < startedAt)
        ) {
          client.setQueryData(key, result);
        }
      }
      return result;
    },
  });
}

// 总成绩查询已按自己的策略完成重试。把失败传给依赖方时保留错误类型，
// 但不让科目和统计各自重新启动整条成绩请求，也不修改共享的原始错误。
async function requiredExamResult(
  client: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  reportId?: string,
) {
  try {
    return await client.fetchQuery(examResultQueryOptions(accountId, revision, examId, reportId));
  } catch (error) {
    if (error instanceof ProviderError && error.retryable)
      throw new ProviderError(error.code, error.message);
    throw error;
  }
}

export function subjectQueryOptions(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  subjectId: string,
  subject?: string,
  reportId?: string,
) {
  return queryOptions({
    queryKey: accountQueryKeys.subject(accountId, revision, examId, subjectId, reportId),
    enabled: !!revision,
    queryFn: async ({ signal }): Promise<SubjectDetail> => {
      // The result query owns its signal so one consumer cannot cancel a shared request.
      const result = await requiredExamResult(queryClient, accountId, revision, examId, reportId);
      throwIfAborted(signal);
      return withAccount(
        accountId,
        async (provider, session, requestSignal) => {
          if (!provider.getSubjectDetail) {
            const cached = result.subjects.find(
              (item) => item.id === subjectId || item.subject === subjectId,
            );
            return {
              subjectId,
              subject: cached?.subject ?? subject ?? '未命名科目',
              score: cached?.score,
              maxScore: cached?.maxScore,
              grade: cached?.grade,
              providerContext: cached?.providerContext,
            };
          }
          const detail = await provider.getSubjectDetail(session, examId, subjectId, result, {
            signal: requestSignal,
            reportId,
          });
          throwIfAborted(requestSignal);
          // 未随详情返回答题卡不代表平台没有图片，保留独立答题卡查询。
          if (detail.answerSheets !== undefined)
            queryClient.setQueryData(
              accountQueryKeys.sheets(accountId, revision, examId, subjectId, reportId),
              detail.answerSheets,
            );
          return detail;
        },
        signal,
        revision,
      );
    },
  });
}

type SubjectResourceFetcher<T> = (
  session: AuthSession,
  examId: string,
  subjectId: string,
  cachedResult?: ExamResult,
  options?: ProviderRequestOptions,
) => Promise<T>;

/**
 * 传入已缓存的同一份报告。资源需要科目元数据时，由 Provider 决定缺失时补查哪些接口。
 */
function subjectResourceQueryOptions<T>(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  queryKey: readonly unknown[],
  enabled: boolean,
  pick: (provider: ScoreProvider) => SubjectResourceFetcher<T> | undefined,
  subjectId: string,
  fallback: T,
  reportId?: string,
  requireResult = false,
) {
  return queryOptions({
    queryKey,
    enabled: enabled && !!revision,
    queryFn: async ({ signal }): Promise<T> => {
      // 统计和科目详情共享总成绩请求，在进入账号会话前等待，避免嵌套加锁。
      const sharedResult = requireResult
        ? await requiredExamResult(queryClient, accountId, revision, examId, reportId)
        : undefined;
      throwIfAborted(signal);
      return withAccount(
        accountId,
        async (provider, session, requestSignal) => {
          const fetchResource = pick(provider);
          if (!fetchResource) return fallback;
          throwIfAborted(requestSignal);
          const result =
            sharedResult ??
            queryClient.getQueryData<ExamResult>(
              accountQueryKeys.result(accountId, revision, examId, reportId),
            );
          return fetchResource.call(provider, session, examId, subjectId, result, {
            signal: requestSignal,
            reportId,
          });
        },
        signal,
        revision,
      );
    },
  });
}

function sheetQueryOptions(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  queryKey: readonly unknown[],
  enabled: boolean,
  pick: (provider: ScoreProvider) => SubjectResourceFetcher<AnswerSheet[]> | undefined,
  subjectId: string,
  reportId?: string,
) {
  return subjectResourceQueryOptions<AnswerSheet[]>(
    queryClient,
    accountId,
    revision,
    examId,
    queryKey,
    enabled,
    pick,
    subjectId,
    [],
    reportId,
  );
}

export function answerSheetsQueryOptions(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  subjectId?: string,
  reportId?: string,
) {
  return sheetQueryOptions(
    queryClient,
    accountId,
    revision,
    examId,
    accountQueryKeys.sheets(accountId, revision, examId, subjectId, reportId),
    !!subjectId,
    (provider) => (subjectId ? provider.getAnswerSheets : undefined),
    subjectId ?? '',
    reportId,
  );
}

/**
 * 答题卡/原卷图片的归档状态；仅在界面确认图片是 OSS 归档对象后启用。
 * 重新进入页面时默认重新向平台确认 restoring，而不是只信本地记录；
 * 60 秒内复用缓存，避免刚点击恢复就退出再进入时把状态读回旧值。
 */
export function sheetArchiveQueryOptions(
  accountId: string,
  revision: string | undefined,
  examId: string,
  subjectId: string | undefined,
  enabled: boolean,
) {
  return queryOptions({
    queryKey: accountQueryKeys.sheetArchive(accountId, revision, examId, subjectId ?? ''),
    enabled: enabled && !!revision && !!subjectId,
    staleTime: 60000,
    queryFn: ({ signal }): Promise<SheetArchiveState | undefined> =>
      withAccount(
        accountId,
        (provider, session, requestSignal) =>
          provider.getSheetArchiveState
            ? provider.getSheetArchiveState(session, examId, subjectId!, {
                signal: requestSignal,
              })
            : Promise.resolve(undefined),
        signal,
        revision,
      ),
  });
}

/** 用户显式点击“恢复”后调用；平台侧写操作，不自动重试。 */
export async function restoreSheetArchive({
  accountId,
  revision,
  examId,
  subjectId,
}: {
  accountId: string;
  revision: string;
  examId: string;
  subjectId: string;
}): Promise<void> {
  const failure = await withAccount(
    accountId,
    async (provider, session, signal) => {
      if (!provider.restoreSheetArchive)
        throw new ProviderError('UNSUPPORTED', '该平台不支持恢复归档图片');
      try {
        await provider.restoreSheetArchive(session, examId, subjectId, { signal });
      } catch (error) {
        // 已发起的写请求由用户确认后再试，避免账号层恢复会话时自动重放。
        return { error };
      }
    },
    undefined,
    revision,
  );
  if (failure) throw failure.error;
}

/** 带分数水印的答题卡（各题得分标注在图片上）；与无水印版使用独立的查询键，互不覆盖。 */
export function watermarkedAnswerSheetsQueryOptions(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  subjectId: string,
  reportId?: string,
) {
  return sheetQueryOptions(
    queryClient,
    accountId,
    revision,
    examId,
    accountQueryKeys.watermarkedSheets(accountId, revision, examId, subjectId, reportId),
    true,
    (provider) => provider.getWatermarkedAnswerSheets,
    subjectId,
    reportId,
  );
}

/** 试卷原卷扫描图；与答题卡、水印答题卡都是独立图片集，各自使用独立查询键。地址是短期签名直链，过期由界面重新获取。 */
export function paperImagesQueryOptions(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  subjectId: string,
  reportId?: string,
) {
  return sheetQueryOptions(
    queryClient,
    accountId,
    revision,
    examId,
    accountQueryKeys.papers(accountId, revision, examId, subjectId, reportId),
    !!subjectId,
    (provider) => provider.getPaperImages,
    subjectId,
    reportId,
  );
}

/** 作文题干与本人作答扫描图；仅在科目确有作文数据时启用（enabled 由界面按 providerContext 判断）。 */
export function essayQueryOptions(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  subjectId: string,
  enabled: boolean,
  reportId?: string,
) {
  return subjectResourceQueryOptions<EssayDetail>(
    queryClient,
    accountId,
    revision,
    examId,
    accountQueryKeys.essay(accountId, revision, examId, subjectId, reportId),
    enabled,
    (provider) => provider.getEssayDetail,
    subjectId,
    { answerSheets: [] },
    reportId,
  );
}

/** 科目级统计（如参考人数）；懒加载，与科目详情相互独立。 */
export function subjectStatisticsQueryOptions(
  queryClient: QueryClient,
  accountId: string,
  revision: string | undefined,
  examId: string,
  subjectId: string,
  enabled: boolean,
  reportId?: string,
) {
  return subjectResourceQueryOptions<SubjectStatistic[]>(
    queryClient,
    accountId,
    revision,
    examId,
    accountQueryKeys.subjectStatistics(accountId, revision, examId, subjectId, reportId),
    enabled,
    (provider) => provider.getSubjectStatistics,
    subjectId,
    [],
    reportId,
    true,
  );
}

/** 待认领考试列表；首页与认领页共用同一份缓存。 */
export function unclaimedExamsQueryOptions(accountId: string, revision: string | undefined) {
  return queryOptions({
    queryKey: accountQueryKeys.unclaimedExams(accountId, revision),
    enabled: !!revision,
    queryFn: ({ signal }) =>
      withAccount(
        accountId,
        (provider, session, requestSignal) =>
          provider.getUnclaimedExams
            ? provider.getUnclaimedExams(session, { signal: requestSignal })
            : Promise.resolve([]),
        signal,
        revision,
      ),
  });
}
