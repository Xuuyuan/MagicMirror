import { useState } from 'react';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  withDecay,
  cancelAnimation,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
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
  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value * fit }],
  }));
  const pan = Gesture.Pan()
    .minDistance(6)
    .averageTouches(true)
    .onBegin(() => {
      multi.set(false);
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(scale);
      start.set({ x: x.value, y: y.value, scale: scale.value, fx: 0, fy: 0 });
    })
    .onTouchesDown((e) => {
      if (e.numberOfTouches > 1) multi.set(true);
    })
    .onUpdate((e) => {
      if (multi.value || e.numberOfPointers > 1) return;
      const mx = Math.max(0, (width * fit * scale.value - w) / 2);
      const my = Math.max(0, (height * fit * scale.value - h) / 2);
      x.set(Math.max(-mx, Math.min(mx, start.value.x + e.translationX)));
      y.set(Math.max(-my, Math.min(my, start.value.y + e.translationY)));
    })
    .onEnd((e, ok) => {
      if (!ok || multi.value) return;
      if (scale.value <= 1) {
        if (
          onSwipe &&
          Math.abs(e.translationX) >= 48 &&
          Math.abs(e.translationX) > 1.25 * Math.abs(e.translationY)
        )
          scheduleOnRN(onSwipe, e.translationX < 0 ? 1 : -1);
        return;
      }
      const mx = Math.max(0, (width * fit * scale.value - w) / 2);
      const my = Math.max(0, (height * fit * scale.value - h) / 2);
      if (mx) x.set(withDecay({ velocity: e.velocityX, clamp: [-mx, mx] }));
      if (my) y.set(withDecay({ velocity: e.velocityY, clamp: [-my, my] }));
    });
  const pinch = Gesture.Pinch()
    .onStart((e) => {
      multi.set(true);
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(scale);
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
      const next = Math.max(1, Math.min(initial.scale * e.scale, 4 * Math.max(1, 1 / fit)));
      const mx = Math.max(0, (width * fit * next - w) / 2);
      const my = Math.max(0, (height * fit * next - h) / 2);
      x.set(
        Math.max(
          -mx,
          Math.min(mx, e.focalX - w / 2 - ((initial.fx - initial.x) * next) / initial.scale),
        ),
      );
      y.set(
        Math.max(
          -my,
          Math.min(my, e.focalY - h / 2 - ((initial.fy - initial.y) * next) / initial.scale),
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
