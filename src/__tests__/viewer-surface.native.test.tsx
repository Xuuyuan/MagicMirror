/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { ViewerSurface } from '../viewer-surface.native';

type Handler = (event: Record<string, number>, ok?: boolean) => void;
type Gesture = Record<string, Handler>;
type Layout = { width: number; height: number };
let mockLayout: (event: { nativeEvent: { layout: Layout } }) => void;
let mockRace: [[Gesture, Gesture], Gesture, [Gesture, Gesture]];
let mockStyle: () => { transform: object[] };
let mockProgress = 1;

jest.mock('react-native-gesture-handler', () => {
  function gesture() {
    const handlers: Gesture = {};
    const chain = {
      minDistance: () => chain,
      averageTouches: () => chain,
      numberOfTaps: () => chain,
      maxDelay: () => chain,
      minDuration: () => chain,
      maxDistance: () => chain,
      onBegin: (fn: Handler) => register('begin', fn),
      onTouchesDown: (fn: Handler) => register('down', fn),
      onStart: (fn: Handler) => register('start', fn),
      onUpdate: (fn: Handler) => register('update', fn),
      onEnd: (fn: Handler) => register('end', fn),
      handlers,
    };
    function register(name: string, fn: Handler): typeof chain {
      handlers[name] = fn;
      return chain;
    }
    return chain;
  }
  const group = (...items: { handlers: Gesture }[]) => items.map((item) => item.handlers);
  return {
    Gesture: {
      Pan: gesture,
      Pinch: gesture,
      Tap: gesture,
      LongPress: gesture,
      Simultaneous: group,
      Exclusive: group,
      Race: (move: Gesture[], hold: { handlers: Gesture }, taps: Gesture[]) => [
        move,
        hold.handlers,
        taps,
      ],
    },
    GestureHandlerRootView: ({
      onLayout,
      children,
    }: {
      onLayout: typeof mockLayout;
      children: ReactNode;
    }) => {
      mockLayout = onLayout;
      return children;
    },
    GestureDetector: ({ gesture, children }: { gesture: typeof mockRace; children: ReactNode }) => {
      mockRace = gesture;
      return children;
    },
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnUI: (fn: () => void) => fn(),
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    View: ({ children }: { children: ReactNode }) => children,
    FadeIn: { duration: jest.fn() },
    useAnimatedStyle: (style: typeof mockStyle) => {
      mockStyle = style;
    },
    useSharedValue: (value: unknown) =>
      useState(() => ({
        value,
        set(next: unknown) {
          this.value = typeof next === 'function' ? next(this.value) : next;
        },
      }))[0],
    cancelAnimation: jest.fn(),
    withTiming: (target: number) => (from: number) => from + (target - from) * mockProgress,
    withDecay: () => (from: number) => from,
  };
});

const { createRoot } = jest.requireActual<{
  createRoot: (element: Element) => { render: (element: ReactNode) => void; unmount: () => void };
}>('react-dom/client');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const resize = (width: number, height: number) =>
  act(() => mockLayout({ nativeEvent: { layout: { width, height } } }));
const swipe = jest.fn();
const dismiss = jest.fn();
const hold = jest.fn();
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  mockProgress = 1;
  root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <ViewerSurface
        natural={{ width: 1000, height: 1000 }}
        onSwipe={swipe}
        onDismiss={dismiss}
        onLongPress={hold}
      >
        image
      </ViewerSurface>,
    ),
  );
  resize(400, 800);
});
afterEach(() =>
  act(() => {
    root.unmount();
  }),
);

const drag = { translationX: -120, translationY: 0, numberOfPointers: 1 };
it('双指操作不翻页，新单指拖动生效，旋转后重新限制位移', () => {
  const [[pan, pinch]] = mockRace;
  pan.begin({});
  pan.down({ numberOfTouches: 2 });
  pinch.start({ focalX: 200, focalY: 400 });
  pinch.update({ focalX: 200, focalY: 400, scale: 2 });
  pan.update(drag);
  pan.end(drag, true);
  expect(swipe).not.toHaveBeenCalled();
  expect(mockStyle().transform[0]).toEqual({ translateX: 0 });
  pan.begin({});
  pan.update(drag);
  expect(mockStyle().transform[0]).toEqual({ translateX: -120 });
  resize(800, 400);
  expect(mockStyle().transform[0]).toEqual({ translateX: 0 });
});

it('打断双击还原时先约束偏移，接近适配比例时允许立即翻页', () => {
  const [[pan], , [zoom]] = mockRace;
  zoom.end({}, true);
  pan.begin({});
  pan.update({ ...drag, translationY: 100 });
  mockProgress = 0.5;
  zoom.end({}, true);
  expect(mockStyle().transform[1]).toEqual({ translateY: 50 });
  pan.begin({});
  expect(mockStyle().transform[1]).toEqual({ translateY: 0 });
  zoom.end({}, true);
  mockProgress = 0.995;
  zoom.end({}, true);
  pan.begin({});
  pan.end(drag, true);
  expect(swipe).toHaveBeenCalledWith(1);
});

it('长按获胜时取消横滑，只有点击图片外才关闭', () => {
  const [[pan], press, [, tap]] = mockRace;
  pan.begin({});
  press.start({});
  pan.end(drag, false);
  expect(hold).toHaveBeenCalledTimes(1);
  expect(swipe).not.toHaveBeenCalled();
  tap.end({ x: 200, y: 400 }, true);
  expect(dismiss).not.toHaveBeenCalled();
  tap.end({ x: 200, y: 10 }, true);
  expect(dismiss).toHaveBeenCalledTimes(1);
});
