import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  StatusBar,
  useWindowDimensions,
  View,
  type ImageStyle,
  type ViewStyle,
} from 'react-native';
import { ActivityIndicator, Button, Text } from 'react-native-paper';
import {
  fetchSheetImage,
  sheetImageErrorMessage,
  sheetImageFailureMessage,
} from '@/src/services/sheet-images';
import type { AnswerSheet } from '@/src/domain/models';
import { imageRegionBounds, imageRegionLayout } from '@/src/domain/image-region';
import { ViewerSurface } from './viewer-surface';
import { httpImageUrl } from '@/src/domain/image-uri';

function useImageRequestKey(
  sheet: AnswerSheet,
  reloadKey = 0,
  cropKey?: string,
  cacheAccountId?: string,
) {
  const { url, headers, downloadWithoutCredentials } = sheet;
  return useMemo(
    () => ({ url, headers, downloadWithoutCredentials, reloadKey, cropKey, cacheAccountId }),
    [url, headers, downloadWithoutCredentials, reloadKey, cropKey, cacheAccountId],
  );
}

function WholeSheetImage({
  sheet,
  cacheAccountId,
  style,
  reloadKey = 0,
  onError,
  onLoad,
  shouldForceRefresh,
  resizeMethod = 'none',
}: {
  sheet: AnswerSheet;
  cacheAccountId?: string;
  style: ImageStyle & ViewStyle;
  reloadKey?: number;
  onError?: (message?: string) => void;
  onLoad?: (width: number, height: number) => void;
  shouldForceRefresh?: () => boolean;
  /** Android 解码方式：列表用 resize（按显示尺寸解码，避免整页扫描件吃满堆），查看器保持 none（缩放清晰）。 */ resizeMethod?:
    'none' | 'resize' | 'auto';
}) {
  const key = useImageRequestKey(sheet, reloadKey, undefined, cacheAccountId);
  const [attempt, setAttempt] = useState<{
    key: typeof key;
    uri?: string;
    failed?: string;
    fallback?: boolean;
    reloadRemote?: boolean;
  }>();
  const requiresLocalImage = !!sheet.headers || !!sheet.downloadWithoutCredentials;
  const state = attempt?.key === key ? attempt : { key };
  const callbacks = useRef({ onError, onLoad, shouldForceRefresh });
  useEffect(() => {
    callbacks.current = { onError, onLoad, shouldForceRefresh };
  }, [onError, onLoad, shouldForceRefresh]);
  const task = useRef<{
    key: typeof key;
    active: boolean;
    done: boolean;
    timer?: ReturnType<typeof setTimeout>;
  } | null>(null);
  const fail = useCallback(async () => {
    const current = task.current;
    if (!current?.active || current.key !== key || current.done) return;
    current.done = true;
    clearTimeout(current.timer);
    const message = await sheetImageErrorMessage(sheet.url);
    if (!current.active) return;
    setAttempt({ key, failed: message });
    callbacks.current.onError?.(message);
  }, [key, sheet.url]);
  const handleLoad = (event: { nativeEvent: { source: { width: number; height: number } } }) => {
    const current = task.current;
    if (!current?.active || current.key !== key || current.done) return;
    current.done = true;
    clearTimeout(current.timer);
    callbacks.current.onLoad?.(event.nativeEvent.source.width, event.nativeEvent.source.height);
  };
  useEffect(() => {
    const controller = new AbortController();
    const current = {
      key,
      active: true,
      done: false,
      timer: setTimeout(() => {
        controller.abort();
        void fail();
      }, 20000),
    };
    task.current = current;
    const forceRefresh = callbacks.current.shouldForceRefresh?.() ?? reloadKey > 0;
    const reloadRemote = forceRefresh && !requiresLocalImage && !!httpImageUrl(sheet.url);
    let releaseCache: (() => void) | undefined;
    const image = fetchSheetImage(
      sheet.url,
      sheet.downloadWithoutCredentials ? undefined : sheet.headers,
      forceRefresh,
      sheet.downloadWithoutCredentials,
      {
        accountId: cacheAccountId,
        signal: controller.signal,
        retain: (release) => {
          if (current.active && !current.done) releaseCache = release;
          else release();
        },
      },
    );
    void image
      .then((uri) => {
        if (current.active && !current.done) setAttempt({ key, uri, reloadRemote });
      })
      .catch(() => {
        if (!current.active || current.done) return;
        if (requiresLocalImage) void fail();
        else setAttempt({ key, fallback: true, reloadRemote });
      });
    return () => {
      current.active = false;
      controller.abort();
      clearTimeout(current.timer);
      releaseCache?.();
    };
  }, [
    key,
    cacheAccountId,
    reloadKey,
    sheet.url,
    sheet.headers,
    sheet.downloadWithoutCredentials,
    requiresLocalImage,
    fail,
  ]);
  if (state.failed)
    return (
      <View style={[style, { alignItems: 'center', justifyContent: 'center', padding: 16 }]}>
        {!onError && <Text>{state.failed}</Text>}
      </View>
    );
  const uri = state.fallback ? sheet.url : state.uri;
  if (!uri)
    return (
      <View style={[style, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator />
      </View>
    );
  return (
    <Image
      source={state.reloadRemote && uri === sheet.url ? { uri, cache: 'reload' } : { uri }}
      style={style}
      resizeMode="contain"
      resizeMethod={resizeMethod}
      onLoad={handleLoad}
      onError={() => {
        const current = task.current;
        if (!current?.active || current.key !== key || current.done) return;
        if (uri === sheet.url || requiresLocalImage) void fail();
        else setAttempt({ key, fallback: true, reloadRemote: state.reloadRemote });
      }}
    />
  );
}

type SheetImageProps = Parameters<typeof WholeSheetImage>[0];

export function SheetImage(props: SheetImageProps) {
  return props.sheet.region ? <RegionSheetImage {...props} /> : <WholeSheetImage {...props} />;
}

/** Keep the signed source unchanged; clip only the visible viewport, not the stored image. */
function RegionSheetImage({
  sheet,
  cacheAccountId,
  style,
  reloadKey = 0,
  onError,
  onLoad,
  shouldForceRefresh,
  resizeMethod,
}: SheetImageProps) {
  const cropKey = JSON.stringify([sheet.url, reloadKey, sheet.region]);
  const key = useImageRequestKey(sheet, reloadKey, cropKey, cacheAccountId);
  const [source, setSource] = useState<{ key: typeof key; width: number; height: number }>();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [failure, setFailure] = useState<{ key: typeof key; message: string }>();
  const natural = source?.key === key ? source : undefined;
  const layout =
    natural &&
    imageRegionLayout(
      sheet.region!,
      natural.width,
      natural.height,
      viewport.width,
      viewport.height,
    );
  if (failure?.key === key)
    return (
      <View style={[style, { alignItems: 'center', justifyContent: 'center', padding: 16 }]}>
        {!onError && <Text>{failure.message}</Text>}
      </View>
    );
  return (
    <View
      style={[style, { overflow: 'hidden' }]}
      onLayout={(event) => setViewport(event.nativeEvent.layout)}
    >
      <WholeSheetImage
        key={cropKey}
        sheet={sheet}
        cacheAccountId={cacheAccountId}
        reloadKey={reloadKey}
        shouldForceRefresh={shouldForceRefresh}
        resizeMethod={resizeMethod}
        style={
          layout
            ? { ...layout, position: 'absolute' }
            : { width: '100%', height: '100%', opacity: 0 }
        }
        onError={(message = sheetImageFailureMessage) => {
          setFailure({ key, message });
          onError?.(message);
        }}
        onLoad={(width, height) => {
          const bounds = imageRegionBounds(sheet.region!, width, height);
          if (!bounds) {
            setFailure({ key, message: sheetImageFailureMessage });
            onError?.(sheetImageFailureMessage);
            return;
          }
          setFailure(undefined);
          setSource({ key, width, height });
          onLoad?.(bounds.width, bounds.height);
        }}
      />
      {!layout ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ActivityIndicator />
        </View>
      ) : null}
    </View>
  );
}

export function AdaptiveSheetImage({
  sheet,
  cacheAccountId,
  reloadKey,
  onError,
  shouldForceRefresh,
  onLoaded,
}: {
  sheet: AnswerSheet;
  cacheAccountId?: string;
  reloadKey?: number;
  onError?: (message?: string) => void;
  shouldForceRefresh?: () => boolean;
  onLoaded?: () => void;
}) {
  const [containerWidth, setContainerWidth] = useState(0);
  const [ratio, setRatio] = useState<number>();
  const height =
    containerWidth > 0
      ? ratio !== undefined
        ? Math.min(520, Math.max(48, Math.round(containerWidth * ratio)))
        : 220
      : 360;
  return (
    <View onLayout={(event) => setContainerWidth(event.nativeEvent.layout.width)}>
      <SheetImage
        sheet={sheet}
        cacheAccountId={cacheAccountId}
        resizeMethod="resize"
        style={{ width: '100%', height }}
        reloadKey={reloadKey}
        shouldForceRefresh={shouldForceRefresh}
        onError={onError}
        onLoad={(width, imageHeight) => {
          if (width > 0 && imageHeight > 0) setRatio(imageHeight / width);
          onLoaded?.();
        }}
      />
    </View>
  );
}

/**
 * 全屏图片查看器（类似聊天软件的看图）：黑色遮罩铺满屏幕，图片初始适配屏幕。
 * 支持捏合缩放（上限可达原图 1:1）、单指拖动（有边界）、双击在「适配屏幕/原图大小」间切换；
 * 长按触发 `onLongPress`（用于保存/复制等操作）；点击图片外的遮罩或系统返回键退出。
 */
export function SheetViewerModal({
  sheet,
  sheets,
  initialIndex = 0,
  subjectName,
  kind = '答题卡',
  cacheAccountId,
  onDismiss,
  onLongPress,
  onImageError,
}: {
  sheet?: AnswerSheet;
  sheets?: AnswerSheet[];
  initialIndex?: number;
  subjectName?: string;
  kind?: '答题详情' | '答题卡' | '原卷' | '作文';
  cacheAccountId?: string;
  onDismiss: () => void;
  onLongPress?: (sheet: AnswerSheet) => void;
  onImageError?: (message: string) => void;
}) {
  const items = useMemo(() => sheets ?? (sheet ? [sheet] : []), [sheets, sheet]);
  // 只在图集或打开位置变化时计算标识，翻页不再遍历所有签名地址和裁切区域。
  const key = useMemo(
    () =>
      JSON.stringify([
        initialIndex,
        cacheAccountId,
        subjectName,
        kind,
        items.map((item) => [item.url, item.region]),
      ]),
    [initialIndex, cacheAccountId, subjectName, kind, items],
  );
  const [page, setPage] = useState<{ key: string; index: number; direction: -1 | 1 }>();
  const index = page?.key === key ? page.index : initialIndex;
  const current = items[index];
  const direction = page?.key === key ? page.direction : initialIndex === items.length - 1 ? -1 : 1;
  const adjacent = items[index + direction];
  const pendingLocal = useRef<{
    sheet: AnswerSheet;
    accountId: string;
    controller: AbortController;
  }>(undefined);
  useEffect(() => () => pendingLocal.current?.controller.abort(), []);
  useEffect(() => {
    // 预取页成为当前页时保留订阅，让图片组件算完缓存键后接入同一个下载。
    // 离开该页时再释放；反向翻页、切换账号或图源则立即取消。
    const previous = pendingLocal.current;
    pendingLocal.current = undefined;
    const releasePrevious = () => previous?.controller.abort();
    if (previous && (previous.sheet !== current || previous.accountId !== cacheAccountId))
      releasePrevious();
    if (
      !current ||
      !adjacent ||
      current.url === adjacent.url ||
      !cacheAccountId ||
      !httpImageUrl(adjacent.url)
    )
      return releasePrevious;
    let requestId: number | undefined;
    const timer = setTimeout(() => {
      if (!adjacent.headers && !adjacent.downloadWithoutCredentials) {
        if (!Image.abortPrefetch) return;
        // Android supplies the request ID via a callback missing from the shared RN declaration.
        const prefetch: (url: string, onId: (id: number) => void) => Promise<boolean> =
          Image.prefetch;
        void prefetch(adjacent.url, (id) => {
          requestId = id;
        })
          .catch(() => undefined)
          .finally(() => {
            requestId = undefined;
          });
        return;
      }
      const controller = new AbortController();
      pendingLocal.current = { sheet: adjacent, accountId: cacheAccountId, controller };
      void fetchSheetImage(
        adjacent.url,
        adjacent.downloadWithoutCredentials ? undefined : adjacent.headers,
        false,
        adjacent.downloadWithoutCredentials,
        {
          accountId: cacheAccountId,
          signal: controller.signal,
          retain: (release) => release(),
        },
      ).catch(() => undefined);
    }, 400);
    return () => {
      clearTimeout(timer);
      releasePrevious();
      if (requestId !== undefined) Image.abortPrefetch?.(requestId);
    };
  }, [current, adjacent, cacheAccountId]);
  const canSave = !!onLongPress && !current?.region;
  function dismiss() {
    setPage(undefined);
    onDismiss();
  }
  function turnPage(direction: -1 | 1) {
    const next = index + direction;
    if (next >= 0 && next < items.length) setPage({ key, index: next, direction });
  }
  return (
    <Modal
      transparent
      animationType="fade"
      visible={!!current}
      onRequestClose={dismiss}
      statusBarTranslucent
    >
      {current ? (
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: 36,
              paddingBottom: 10,
              paddingHorizontal: 12,
              backgroundColor: 'rgba(0,0,0,0.68)',
              gap: 8,
            }}
          >
            <View style={{ width: 56 }}>
              <Button compact textColor="#fff" accessibilityLabel="关闭图片预览" onPress={dismiss}>
                关闭
              </Button>
            </View>
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                color: '#fff',
                textAlign: 'center',
                fontWeight: '600',
              }}
            >
              {`${subjectName ?? current.subject}-${kind}${items.length > 1 ? ` (${index + 1}/${items.length})` : ''}`}
            </Text>
            <View style={{ width: 56 }} />
          </View>
          <ImageViewer
            key={`${key}|${index}`}
            sheet={current}
            cacheAccountId={cacheAccountId}
            onDismiss={dismiss}
            onLongPress={canSave ? onLongPress : undefined}
            onImageError={onImageError}
            onSwipe={items.length > 1 ? turnPage : undefined}
          />
          {items.length > 1 && kind === '答题详情' ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 12,
                paddingTop: 8,
                backgroundColor: '#000',
              }}
            >
              <Button
                compact
                textColor="#fff"
                disabled={index === 0}
                accessibilityLabel="上一作答区域"
                onPress={() => turnPage(-1)}
              >
                上一区域
              </Button>
              <Text style={{ color: '#fff' }} accessibilityLiveRegion="polite">
                区域 {index + 1} / {items.length}
              </Text>
              <Button
                compact
                textColor="#fff"
                disabled={index === items.length - 1}
                accessibilityLabel="下一作答区域"
                onPress={() => turnPage(1)}
              >
                下一区域
              </Button>
            </View>
          ) : null}
          <View style={{ alignItems: 'center', paddingTop: 8, paddingBottom: 32 }}>
            <Text variant="bodySmall" style={{ color: 'rgba(255,255,255,0.72)' }}>
              {canSave ? '双指缩放，长按保存' : '双指缩放'}
            </Text>
          </View>
        </View>
      ) : null}
    </Modal>
  );
}

function ImageViewer({
  sheet,
  cacheAccountId,
  onDismiss,
  onLongPress,
  onImageError,
  onSwipe,
}: {
  sheet: AnswerSheet;
  cacheAccountId?: string;
  onDismiss: () => void;
  onLongPress?: (sheet: AnswerSheet) => void;
  onImageError?: (message: string) => void;
  onSwipe?: (direction: -1 | 1) => void;
}) {
  const { width: screenWidth } = useWindowDimensions();
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const requestKey = useImageRequestKey(sheet, 0, undefined, cacheAccountId);
  const [failure, setFailure] = useState<{ key: typeof requestKey; message: string }>();
  const imageError = failure?.key === requestKey ? failure.message : undefined;
  const baseWidth = natural.width || screenWidth;
  const baseHeight = natural.height || Math.round(screenWidth * 1.4);
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      <ViewerSurface
        natural={natural}
        onDismiss={onDismiss}
        onSwipe={onSwipe}
        onLongPress={onLongPress ? () => onLongPress(sheet) : undefined}
      >
        <SheetImage
          sheet={sheet}
          cacheAccountId={cacheAccountId}
          style={{ width: baseWidth, height: baseHeight }}
          onError={(message) => {
            const text = message ?? sheetImageFailureMessage;
            setFailure({ key: requestKey, message: text });
            onImageError?.(text);
          }}
          onLoad={(width, height) => {
            setFailure(undefined);
            setNatural({ width, height });
          }}
        />
      </ViewerSurface>
      {imageError ? (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            backgroundColor: '#000',
          }}
        >
          <Text style={{ color: '#fff', textAlign: 'center', paddingHorizontal: 24 }}>
            {imageError}
          </Text>
          <Button textColor="#fff" onPress={onDismiss}>
            关闭预览
          </Button>
        </View>
      ) : null}
    </View>
  );
}
