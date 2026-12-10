import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  PanResponder,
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

/** 单指位移超过该距离视为拖动，而不是点击。 */
const tapMoveThreshold = 6;
const pageSwipeThreshold = 48;
/** 按住该时长且未移动视为长按（弹出保存/复制等操作）。 */
const longPressMs = 500;

/** 查看器手势依赖的稳定回调与 ref；回调只在触摸事件里执行，创建 responder 本身是纯操作。 */
interface ViewerGestureDeps {
  distance: (touches: readonly { pageX: number; pageY: number }[]) => number;
  containScale: () => number;
  applyTransform: (nextScale: number, nextOffset: { x: number; y: number }) => void;
  containsPoint: (pageX: number, pageY: number) => boolean;
  onLongPress: () => void;
  gestureRef: {
    current: {
      startScale: number;
      startDistance: number;
      startOffset: { x: number; y: number };
      moved: boolean;
      longPressed: boolean;
      pressTimer: ReturnType<typeof setTimeout> | null;
    };
  };
  transformRef: { current: { scale: number; offset: { x: number; y: number } } };
  lastTapRef: { current: { time: number; x: number; y: number } | null };
  onDismissRef: { current: () => void };
  onSwipeRef: { current: ((direction: -1 | 1) => void) | undefined };
}

/** 取消当前手势的长按计时（移动、捏合、松开时调用）。 */
function cancelPressTimer(gesture: ViewerGestureDeps['gestureRef']['current']): void {
  if (gesture.pressTimer) clearTimeout(gesture.pressTimer);
  gesture.pressTimer = null;
}

/** 创建全屏查看器的手势处理：捏合缩放、单指拖动（有边界）、双击切换适配/原图、长按弹操作、点遮罩退出。 */
function createViewerPanResponder(deps: ViewerGestureDeps) {
  const {
    distance,
    containScale,
    applyTransform,
    containsPoint,
    onLongPress,
    gestureRef,
    transformRef,
    lastTapRef,
    onDismissRef,
    onSwipeRef,
  } = deps;
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => {
      const touch = event.nativeEvent;
      const previous = lastTapRef.current;
      gestureRef.current = {
        startScale: transformRef.current.scale,
        startDistance: distance(touch.touches),
        startOffset: transformRef.current.offset,
        moved: false,
        longPressed: false,
        pressTimer: setTimeout(() => {
          gestureRef.current.longPressed = true;
          onLongPress();
        }, longPressMs),
      };
      if (
        previous &&
        Date.now() - previous.time < 500 &&
        Math.hypot(touch.pageX - previous.x, touch.pageY - previous.y) < 48
      ) {
        // 双击：在「适配屏幕」与「原图大小」之间切换，回到中心；本次按住不再触发长按。
        lastTapRef.current = null;
        cancelPressTimer(gestureRef.current);
        const contain = containScale();
        const original = Math.max(1, contain);
        applyTransform(transformRef.current.scale > (contain + original) / 2 ? contain : original, {
          x: 0,
          y: 0,
        });
      }
    },
    onPanResponderMove: (event, state) => {
      const touches = event.nativeEvent.touches;
      const currentDistance = distance(touches);
      if (touches.length >= 2 && currentDistance > 0) {
        cancelPressTimer(gestureRef.current);
        if (!gestureRef.current.startDistance) gestureRef.current.startDistance = currentDistance;
        gestureRef.current.moved = true;
        applyTransform(
          (gestureRef.current.startScale * currentDistance) / gestureRef.current.startDistance,
          transformRef.current.offset,
        );
        return;
      }
      if (Math.abs(state.dx) > tapMoveThreshold || Math.abs(state.dy) > tapMoveThreshold) {
        cancelPressTimer(gestureRef.current);
        gestureRef.current.moved = true;
      }
      applyTransform(transformRef.current.scale, {
        x: gestureRef.current.startOffset.x + state.dx,
        y: gestureRef.current.startOffset.y + state.dy,
      });
    },
    onPanResponderRelease: (event, state) => {
      const gesture = gestureRef.current;
      cancelPressTimer(gesture);
      // 长按已弹出操作菜单：吞掉本次松开，避免同时触发退出或双击判定。
      if (gesture.longPressed) {
        lastTapRef.current = null;
        return;
      }
      if (gesture.moved) {
        lastTapRef.current = null;
        if (
          state &&
          gesture.startDistance === 0 &&
          gesture.startScale <= containScale() &&
          transformRef.current.scale <= containScale() &&
          Math.abs(state.dx) >= pageSwipeThreshold &&
          Math.abs(state.dx) > 1.25 * Math.abs(state.dy)
        ) {
          onSwipeRef.current?.(state.dx < 0 ? 1 : -1);
        }
        return;
      }
      const touch = event.nativeEvent;
      const x = touch.touches[0]?.pageX ?? touch.pageX;
      const y = touch.touches[0]?.pageY ?? touch.pageY;
      if (!containsPoint(x, y)) {
        onDismissRef.current();
        return;
      }
      lastTapRef.current = { time: Date.now(), x, y };
    },
    onPanResponderTerminate: () => {
      cancelPressTimer(gestureRef.current);
      gestureRef.current.moved = false;
    },
    onPanResponderTerminationRequest: () => false,
  });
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
  const items = sheets ?? (sheet ? [sheet] : []);
  const key = JSON.stringify([
    initialIndex,
    cacheAccountId,
    subjectName,
    kind,
    items.map((item) => [item.url, item.region]),
  ]);
  const [page, setPage] = useState<{ key: string; index: number }>();
  const index = page?.key === key ? page.index : initialIndex;
  const current = items[index];
  const canSave = !!onLongPress && !current?.region;
  function dismiss() {
    setPage(undefined);
    onDismiss();
  }
  function turnPage(direction: -1 | 1) {
    const next = index + direction;
    if (next >= 0 && next < items.length) setPage({ key, index: next });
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
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const requestKey = useImageRequestKey(sheet, 0, undefined, cacheAccountId);
  const [failure, setFailure] = useState<{ key: typeof requestKey; message: string }>();
  const imageError = failure?.key === requestKey ? failure.message : undefined;
  const [transform, setTransform] = useState({ scale: 1, offset: { x: 0, y: 0 } });
  const screenRef = useRef({ width: screenWidth, height: screenHeight });
  const naturalRef = useRef({ width: 0, height: 0 });
  const transformRef = useRef({ scale: 1, offset: { x: 0, y: 0 } });
  const gestureRef = useRef({
    startScale: 1,
    startDistance: 0,
    startOffset: { x: 0, y: 0 },
    moved: false,
    longPressed: false,
    pressTimer: null as ReturnType<typeof setTimeout> | null,
  });
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const onDismissRef = useRef(onDismiss);
  const onSwipeRef = useRef(onSwipe);
  const longPressRef = useRef(onLongPress);
  const onImageErrorRef = useRef(onImageError);
  const sheetRef = useRef(sheet);
  const distance = useCallback(
    (touches: readonly { pageX: number; pageY: number }[]) =>
      touches.length < 2
        ? 0
        : Math.hypot(touches[1].pageX - touches[0].pageX, touches[1].pageY - touches[0].pageY),
    [],
  );
  useEffect(() => {
    onDismissRef.current = onDismiss;
    onSwipeRef.current = onSwipe;
  }, [onDismiss, onSwipe]);
  useEffect(() => {
    longPressRef.current = onLongPress;
    onImageErrorRef.current = onImageError;
    sheetRef.current = sheet;
  }, [onLongPress, onImageError, sheet]);
  const fireLongPress = useCallback(() => {
    const current = sheetRef.current;
    longPressRef.current?.(current);
  }, []);

  const containScale = useCallback((): number => {
    const screen = screenRef.current;
    const size = naturalRef.current;
    return size.width > 0 ? Math.min(screen.width / size.width, screen.height / size.height) : 1;
  }, []);

  const applyTransform = useCallback(
    (nextScale: number, nextOffset: { x: number; y: number }) => {
      const screen = screenRef.current;
      const size = naturalRef.current;
      const contain = containScale();
      const boundedScale = Math.min(Math.max(1, contain) * 4, Math.max(contain, nextScale));
      const maxX = Math.max(0, (size.width * boundedScale - screen.width) / 2);
      const maxY = Math.max(0, (size.height * boundedScale - screen.height) / 2);
      const boundedOffset = {
        x: Math.min(maxX, Math.max(-maxX, nextOffset.x)),
        y: Math.min(maxY, Math.max(-maxY, nextOffset.y)),
      };
      const current = transformRef.current;
      if (
        current.scale === boundedScale &&
        current.offset.x === boundedOffset.x &&
        current.offset.y === boundedOffset.y
      )
        return;
      const next = { scale: boundedScale, offset: boundedOffset };
      transformRef.current = next;
      setTransform(next);
    },
    [containScale],
  );

  const containsPoint = useCallback((pageX: number, pageY: number): boolean => {
    const screen = screenRef.current;
    const size = naturalRef.current;
    const { scale, offset } = transformRef.current;
    return (
      Math.abs(pageX - (screen.width / 2 + offset.x)) <= (size.width * scale) / 2 &&
      Math.abs(pageY - (screen.height / 2 + offset.y)) <= (size.height * scale) / 2
    );
  }, []);

  // 依赖均为稳定回调与 ref，responder 仅创建一次；手势状态全部经 ref 读写，创建放在 effect 里以满足渲染纯度。
  const [panResponder, setPanResponder] = useState<ReturnType<typeof createViewerPanResponder>>();
  useEffect(() => {
    setPanResponder(
      createViewerPanResponder({
        distance,
        containScale,
        applyTransform,
        containsPoint,
        onLongPress: fireLongPress,
        gestureRef,
        transformRef,
        lastTapRef,
        onDismissRef,
        onSwipeRef,
      }),
    );
  }, [applyTransform, containScale, containsPoint, distance, fireLongPress]);
  useEffect(
    () => () => {
      cancelPressTimer(gestureRef.current);
      lastTapRef.current = null;
    },
    [],
  );

  const baseWidth = natural.width || screenWidth;
  const baseHeight = natural.height || Math.round(screenWidth * 1.4);
  return (
    <View
      style={{ flex: 1, backgroundColor: '#000' }}
      onLayout={(event) => {
        screenRef.current = {
          width: event.nativeEvent.layout.width,
          height: event.nativeEvent.layout.height,
        };
        if (naturalRef.current.width > 0) applyTransform(containScale(), { x: 0, y: 0 });
      }}
    >
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      <View style={{ flex: 1 }} {...panResponder?.panHandlers}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <View
            style={{
              transform: [
                { translateX: transform.offset.x },
                { translateY: transform.offset.y },
                { scale: transform.scale },
              ],
            }}
          >
            <SheetImage
              sheet={sheet}
              cacheAccountId={cacheAccountId}
              style={{ width: baseWidth, height: baseHeight }}
              onError={(message) => {
                const text = message ?? sheetImageFailureMessage;
                setFailure({ key: requestKey, message: text });
                onImageErrorRef.current?.(text);
              }}
              onLoad={(imageWidth, imageHeight) => {
                setFailure(undefined);
                naturalRef.current = { width: imageWidth, height: imageHeight };
                setNatural({ width: imageWidth, height: imageHeight });
                applyTransform(containScale(), { x: 0, y: 0 });
              }}
            />
          </View>
        </View>
      </View>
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
