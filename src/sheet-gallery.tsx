import { useRef, useState } from 'react';
import { useQueryClient, type QueryKey, type UseQueryResult } from '@tanstack/react-query';
import { FlatList, Pressable } from 'react-native';
import { Button, Text } from 'react-native-paper';
import type { AnswerSheet } from './domain/models';
import { SheetArchiveNotice } from './sheet-archive';
import { archivedSheetMessage } from './services/sheet-messages';
import { SheetActionsSheet } from './sheet-actions';
import { AdaptiveSheetImage, SheetViewerModal } from './sheet-image';
import { radius } from './theme';
import { Body, Card, ErrorCard, Header, LoadingState, Screen } from './ui';

interface SheetGalleryProps {
  accountId: string;
  revision?: string;
  examId: string;
  subjectId?: string;
  title: string;
  previewKind?: '答题卡' | '原卷';
  missingSubjectText: string;
  loadingText: string;
  emptyText: string;
  refreshText: string;
  imageAccessibilityLabel?: (index: number) => string;
  query: Pick<
    UseQueryResult<AnswerSheet[]>,
    'data' | 'error' | 'isPending' | 'isFetching' | 'refetch'
  >;
  queryKey: QueryKey;
}

interface SheetReload {
  key: number;
  previousData?: AnswerSheet[];
  data: AnswerSheet[];
  previousUrls: Set<string>;
}

interface SheetFailure {
  sheet: AnswerSheet;
  message: string;
}

const emptySheets: AnswerSheet[] = [];

function sameImageRequest(first: AnswerSheet, second: AnswerSheet): boolean {
  if (!!first.downloadWithoutCredentials !== !!second.downloadWithoutCredentials) return false;
  if (first.headers === second.headers) return true;
  if (!first.headers || !second.headers) return false;
  const entries = Object.entries(first.headers);
  const headers = second.headers;
  return (
    entries.length === Object.keys(headers).length &&
    entries.every(([name, value]) => headers[name] === value)
  );
}

/** 答题卡和原卷共用展示与交互；查询及缓存仍由各路由独立提供。 */
export function SheetGallery({
  accountId,
  revision,
  examId,
  subjectId,
  title,
  previewKind = '答题卡',
  missingSubjectText,
  loadingText,
  emptyText,
  refreshText,
  imageAccessibilityLabel,
  query,
  queryKey,
}: SheetGalleryProps) {
  const queryClient = useQueryClient();
  const [zoom, setZoom] = useState<{ sheets: AnswerSheet[]; index: number }>();
  const [actions, setActions] = useState<AnswerSheet>();
  const [imageErrors, setImageErrors] = useState<Map<string, SheetFailure[]>>(() => new Map());
  const [reload, setReload] = useState<SheetReload>();
  const [refreshSnapshot, setRefreshSnapshot] = useState<AnswerSheet[]>();
  const refreshing = useRef(false);
  const loadedAt = useRef(new WeakMap<AnswerSheet, number>());
  const reloadKey = reload?.key ?? 0;
  function imageErrorKey(sheet: AnswerSheet) {
    return JSON.stringify([sheet.subject, sheet.subjectId, sheet.url, reloadKey]);
  }

  // 同一 URL 更换会话或下载方式后，迟到回调只影响产生它的请求。
  function imageError(sheet: AnswerSheet, key = imageErrorKey(sheet)) {
    return imageErrors.get(key)?.find((entry) => sameImageRequest(entry.sheet, sheet))?.message;
  }

  function clearImageError(sheet: AnswerSheet, key: string) {
    setImageErrors((previous) => {
      const errors = previous.get(key);
      if (!errors) return previous;
      const remaining = errors.filter((entry) => !sameImageRequest(entry.sheet, sheet));
      if (remaining.length === errors.length) return previous;
      const next = new Map(previous);
      if (remaining.length) next.set(key, remaining);
      else next.delete(key);
      return next;
    });
  }

  function recordImageError(sheet: AnswerSheet, key: string, message: string) {
    setImageErrors((previous) => {
      const remaining = previous.get(key)?.filter((entry) => !sameImageRequest(entry.sheet, sheet));
      return new Map(previous).set(key, [...(remaining ?? []), { sheet, message }]);
    });
  }

  // refetch 的结果与观察者通知可能分开发送。同一轮中成对切换链接和加载标识。
  const sheets =
    refreshSnapshot ??
    (reload && query.data === reload.previousData ? reload.data : query.data) ??
    emptySheets;
  async function refresh() {
    if (refreshing.current) return;
    refreshing.current = true;
    setRefreshSnapshot(sheets);
    const previousUpdateCount = queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0;
    try {
      const result = await query.refetch({ cancelRefetch: false, throwOnError: true });
      const updateCount = queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0;
      // 取消时 Query 可能以已有数据返回成功状态，此时没有提交新结果。
      if (!result.isSuccess || updateCount <= previousUpdateCount) return;
      setImageErrors(new Map());
      setReload({
        key: reloadKey + 1,
        previousData: query.data,
        data: result.data,
        previousUrls: new Set(sheets.map((sheet) => sheet.url)),
      });
    } catch {
      // 查询失败由 ErrorCard 展示，取消请求时继续使用原来的加载轮次。
    } finally {
      refreshing.current = false;
      setRefreshSnapshot(undefined);
    }
  }
  if (!subjectId)
    return (
      <Screen>
        <Header title={title} back />
        <Body>
          <Card>
            <Text>{missingSubjectText}</Text>
          </Card>
        </Body>
      </Screen>
    );
  if (query.isPending)
    return (
      <Screen>
        <Header title={title} back />
        <LoadingState label={loadingText} />
      </Screen>
    );
  if (query.error && !refreshSnapshot)
    return (
      <Screen>
        <Header title={title} back />
        <Body>
          <ErrorCard error={query.error} retry={() => void refresh()} accountId={accountId} />
        </Body>
      </Screen>
    );
  // 归档是整个图片集的状态：多页答题卡只保留第一页卡片，文案和恢复按钮只出现一次。
  const archived = sheets.some((sheet) => imageError(sheet) === archivedSheetMessage);
  return (
    <Screen>
      <Header title={title} subtitle="点击放大查看 · 长按保存" back />
      {archived ? (
        <Body>
          <Card>
            <Text variant="titleMedium">
              {sheets.length > 1 ? `${sheets[0].subject}（第 1 页）` : sheets[0].subject}
            </Text>
            <SheetArchiveNotice
              accountId={accountId}
              revision={revision}
              examId={examId}
              subjectId={subjectId}
              retry={() => void refresh()}
              retryText={refreshText}
            />
          </Card>
        </Body>
      ) : (
        <FlatList
          data={sheets}
          keyExtractor={(sheet) => `${sheet.subject}-${sheet.url}`}
          contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 24 }}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={5}
          ListEmptyComponent={
            <Card>
              <Text>{emptyText}</Text>
            </Card>
          }
          renderItem={({ item: sheet, index }) => {
            const key = imageErrorKey(sheet);
            const failure = imageError(sheet, key);
            return (
              <Card>
                <Text variant="titleMedium" style={{ fontWeight: '700' }}>
                  {sheets.length > 1 ? `${sheet.subject}（第 ${index + 1} 页）` : sheet.subject}
                </Text>
                <Pressable
                  accessibilityRole={imageAccessibilityLabel ? 'imagebutton' : undefined}
                  accessibilityLabel={imageAccessibilityLabel?.(index)}
                  onPress={() => {
                    clearImageError(sheet, key);
                    setZoom({ sheets, index });
                  }}
                  onLongPress={() => setActions(sheet)}
                >
                  <AdaptiveSheetImage
                    sheet={sheet}
                    cacheAccountId={accountId}
                    reloadKey={reloadKey}
                    shouldForceRefresh={() =>
                      !!reload?.previousUrls.has(sheet.url) &&
                      loadedAt.current.get(sheet) !== reloadKey
                    }
                    onLoaded={() => {
                      if (reloadKey > (loadedAt.current.get(sheet) ?? 0))
                        loadedAt.current.set(sheet, reloadKey);
                      clearImageError(sheet, key);
                    }}
                    onError={(message) => {
                      recordImageError(sheet, key, message ?? '图片链接可能已过期，请重新获取。');
                    }}
                  />
                </Pressable>
                {failure ? (
                  <>
                    <Text>{failure}</Text>
                    <Button
                      mode="outlined"
                      style={{ borderRadius: radius.md }}
                      onPress={() => void refresh()}
                      loading={query.isFetching || !!refreshSnapshot}
                      disabled={!!refreshSnapshot}
                    >
                      {refreshText}
                    </Button>
                  </>
                ) : null}
              </Card>
            );
          }}
        />
      )}
      <SheetViewerModal
        sheets={zoom?.sheets}
        initialIndex={zoom?.index}
        kind={previewKind}
        cacheAccountId={accountId}
        onDismiss={() => setZoom(undefined)}
        onLongPress={setActions}
      />
      <SheetActionsSheet
        sheet={actions}
        cacheAccountId={accountId}
        onDismiss={() => setActions(undefined)}
      />
    </Screen>
  );
}
