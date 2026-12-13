import { useCallback, useEffect, useRef, useState } from 'react';
import { PanResponder, View, useWindowDimensions } from 'react-native';
import type { ViewerProps } from './viewer-props';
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

export function ViewerSurface({ natural, children, onDismiss, onLongPress, onSwipe }: ViewerProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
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
  }, [onLongPress]);
  const fireLongPress = useCallback(() => {
    longPressRef.current?.();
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

  useEffect(() => {
    naturalRef.current = natural;
    if (natural.width > 0) applyTransform(containScale(), { x: 0, y: 0 });
  }, [natural, applyTransform, containScale]);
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
            {children}
          </View>
        </View>
      </View>
    </View>
  );
}
