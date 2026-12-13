import type {
  InfiniteData,
  QueryClient,
  QueryFunctionContext,
  QueryKey,
} from '@tanstack/react-query';
import type { ExamPage } from '@/src/domain/models';
import { withAccount } from './accounts';
import { nextExamPageOffset } from './exams';
import { accountQueryKeys } from './queries';

export function examExtraIds(page: ExamPage) {
  const ids = page
    .filter(
      (exam) => exam.hasResult && exam.isUnion === undefined && exam.availability !== 'unavailable',
    )
    .map((exam) => exam.id);
  return [...new Set(ids)];
}

export function examListOptions(accountId: string, revision?: string, academicYear?: string) {
  const key = accountQueryKeys.exams(accountId, revision);
  return {
    queryKey: academicYear ? [...key, academicYear] : key,
    initialPageParam: 0,
    // 自动刷新和下拉刷新都从首页重建游标，避免重新请求已浏览的历史页。
    // fetchNextPage 仍按 getNextPageParam 追加，载入考试时可显式指定复查页数。
    pages: 1,
    staleTime: 5 * 60 * 1000,
    queryFn: ({ pageParam, signal, client }: QueryFunctionContext<QueryKey, number>) =>
      withAccount(
        accountId,
        async (provider, session, requestSignal) => {
          const page = await provider.getExamList(
            session,
            { offset: pageParam, ...(academicYear ? { academicYear } : {}) },
            { signal: requestSignal, deferExtras: !!provider.getExamExtras },
          );
          // 同一批考试刷新后仍可能缺徽标。只更新当前页对应的查询，不阻塞列表。
          if (provider.getExamExtras && revision && !requestSignal?.aborted) {
            const ids = examExtraIds(page);
            if (ids.length)
              void client.invalidateQueries(
                { queryKey: examExtrasOptions(accountId, revision, ids).queryKey, exact: true },
                { cancelRefetch: false },
              );
          }
          return page;
        },
        signal,
        revision,
      ),
    getNextPageParam: nextExamPageOffset,
  };
}

/** 同页共享一次账号读取。每场考试的属性仅用于本页徽标，不修改基础列表。 */
export function examExtrasOptions(accountId: string, revision: string, ids: string[]) {
  return {
    queryKey: ['account', accountId, revision, 'exam-extras', ids],
    staleTime: 5 * 60_000,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      withAccount(
        accountId,
        async (provider, session, requestSignal) => {
          if (!provider.getExamExtras) return [];
          const getExtras = provider.getExamExtras;
          return Promise.all(
            ids.map(async (id) => ({
              id,
              ...(await getExtras(session, id, { signal: requestSignal })),
            })),
          );
        },
        signal,
        revision,
      ),
  };
}

/** 认领会改变排序，成功后重启分页。载入已有考试只需重新核对其所在的页。 */
export async function refreshChangedExamList(
  client: QueryClient,
  accountId: string,
  revision: string,
  loadedExamId?: string,
) {
  const options = examListOptions(accountId, revision);
  const { queryKey } = options;
  const query = client.getQueryCache().find({ queryKey });
  // 切换账号、重新登录后，不主动为离开的账号发请求。
  if (!query?.isActive()) return client.invalidateQueries({ queryKey });
  await client.cancelQueries({ queryKey });
  if (!query.isActive()) return client.invalidateQueries({ queryKey });
  const firstPage = () => client.prefetchInfiniteQuery({ ...options, staleTime: 0, pages: 1 });
  const cached = client.getQueryData<InfiniteData<ExamPage, number>>(queryKey);
  // 和 mergeExamPages 一致，分页重叠时优先使用最后一次出现的记录。
  const target =
    loadedExamId &&
    cached?.pages
      .slice()
      .reverse()
      .find((page) => page.some((exam) => exam.id === loadedExamId));
  if (!cached || !target || cached.pages.length === 1) return firstPage();

  // 仍交给无限查询处理取消、失败和原子替换。其他页沿用原数组，不重复访问平台。
  const previous = new Map(cached.pageParams.map((offset, i) => [offset, cached.pages[i]]));
  const moved = new Error('考试列表顺序已变化，正在刷新首页');
  await client.prefetchInfiniteQuery({
    ...options,
    staleTime: 0,
    pages: cached.pages.length,
    queryFn: async (context) => {
      if (client.getQueryData(queryKey) !== cached) return options.queryFn(context);
      const page = previous.get(context.pageParam);
      if (page && page !== target) return page;
      const updated = await options.queryFn(context);
      if (updated.length !== target.length || updated.some((exam, i) => exam.id !== target[i].id))
        throw moved;
      return updated;
    },
  });
  if (query.isActive() && query.state.error === moved) await firstPage();
}
