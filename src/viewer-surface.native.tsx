import { useCallback, useEffect, useState } from 'react';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  withDecay,
  cancelAnimation,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import {
  boundedOffset,
  boundedScale,
  dragLimit,
  pinchOffset,
  swipeDirection,
} from './domain/viewer-geometry';
import type { ViewerProps } from './viewer-props';

export function ViewerSurface({ natural, children, onDismiss, onLongPress, onSwipe }: ViewerProps) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const { width: w, height: h } = viewport;
  const { width, height } = natural;
  const fit = width && height && w && h ? Math.min(w / width, h / height) : 1;
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0, scale: 1, fx: 0, fy: 0 });
  const multi = useSharedValue(false);
  const stopAndClamp = useCallback(() => {
    'worklet';
    cancelAnimation(x);
    cancelAnimation(y);
    cancelAnimation(scale);
    // Finish the last 1% of a reset so a new swipe can turn the page.
    const next = scale.value <= 1.01 ? 1 : boundedScale(scale.value, fit);
    scale.set(next);
    x.set(boundedOffset(x.value, dragLimit(width, w, fit * next)));
    y.set(boundedOffset(y.value, dragLimit(height, h, fit * next)));
  }, [w, h, width, height, fit, scale, x, y]);
  useEffect(() => {
    if (width && height && w && h) scheduleOnUI(stopAndClamp);
  }, [w, h, width, height, stopAndClamp]);
  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value * fit }],
  }));
  const pan = Gesture.Pan()
    .minDistance(6)
    .averageTouches(true)
    .onBegin(() => {
      multi.set(false);
      stopAndClamp();
      start.set({ x: x.value, y: y.value, scale: scale.value, fx: 0, fy: 0 });
    })
    .onTouchesDown((e) => {
      if (e.numberOfTouches > 1) multi.set(true);
    })
    .onUpdate((e) => {
      if (multi.value || e.numberOfPointers > 1) return;
      x.set(boundedOffset(start.value.x + e.translationX, dragLimit(width, w, fit * scale.value)));
      y.set(boundedOffset(start.value.y + e.translationY, dragLimit(height, h, fit * scale.value)));
    })
    .onEnd((e, ok) => {
      if (!ok) return;
      const direction = swipeDirection(e.translationX, e.translationY, scale.value, multi.value);
      if (direction && onSwipe) scheduleOnRN(onSwipe, direction);
      if (multi.value || scale.value <= 1) return;
      const mx = dragLimit(width, w, fit * scale.value);
      const my = dragLimit(height, h, fit * scale.value);
      if (mx) x.set(withDecay({ velocity: e.velocityX, clamp: [-mx, mx] }));
      if (my) y.set(withDecay({ velocity: e.velocityY, clamp: [-my, my] }));
    });
  const pinch = Gesture.Pinch()
    .onStart((e) => {
      multi.set(true);
      stopAndClamp();
      start.set({
        x: x.value,
        y: y.value,
        scale: scale.value,
        fx: e.focalX - w / 2,
        fy: e.focalY - h / 2,
      });
    })
    .onUpdate((e) => {
      const initial = start.value;
      const next = boundedScale(initial.scale * e.scale, fit);
      const ratio = next / initial.scale;
      x.set(
        pinchOffset(
          initial.x,
          initial.fx,
          e.focalX - w / 2,
          ratio,
          dragLimit(width, w, fit * next),
        ),
      );
      y.set(
        pinchOffset(
          initial.y,
          initial.fy,
          e.focalY - h / 2,
          ratio,
          dragLimit(height, h, fit * next),
        ),
      );
      scale.set(next);
    });
  const zoom = Gesture.Tap()
    .numberOfTaps(2)
    .maxDelay(500)
    .onEnd((_, ok) => {
      if (!ok) return;
      const original = Math.max(1, 1 / fit);
      scale.set(withTiming(scale.value > (1 + original) / 2 ? 1 : original, { duration: 180 }));
      x.set(withTiming(0, { duration: 180 }));
      y.set(withTiming(0, { duration: 180 }));
    });
  const tap = Gesture.Tap().onEnd((e, ok) => {
    if (
      ok &&
      (Math.abs(e.x - w / 2 - x.value) > (width * fit * scale.value) / 2 ||
        Math.abs(e.y - h / 2 - y.value) > (height * fit * scale.value) / 2)
    )
      scheduleOnRN(onDismiss);
  });
  const hold = Gesture.LongPress()
    .minDuration(500)
    .maxDistance(6)
    .onStart(() => {
      if (onLongPress) scheduleOnRN(onLongPress);
    });
  const gestures = Gesture.Race(
    Gesture.Simultaneous(pan, pinch),
    hold,
    Gesture.Exclusive(zoom, tap),
  );
  return (
    <GestureHandlerRootView
      style={{ flex: 1, overflow: 'hidden' }}
      onLayout={({ nativeEvent: { layout } }) =>
        setViewport((prev) =>
          prev.width === layout.width && prev.height === layout.height
            ? prev
            : { width: layout.width, height: layout.height },
        )
      }
    >
      <GestureDetector gesture={gestures}>
        <Animated.View
          entering={FadeIn.duration(150)}
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
        >
          <Animated.View style={imageStyle}>{children}</Animated.View>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}
