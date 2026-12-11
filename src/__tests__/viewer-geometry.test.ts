import {
  boundedOffset,
  boundedScale,
  dragLimit,
  pinchOffset,
  swipeDirection,
} from '../domain/viewer-geometry';

it('捏合保持焦点下的图像坐标，允许焦点平移且不越界', () => {
  expect(pinchOffset(10, 60, 80, 2, 100)).toBe(-20);
  expect(pinchOffset(10, 60, 80, 1, 100)).toBe(30);
  expect(pinchOffset(10, 60, 80, 4, 80)).toBe(-80);
});

it('横竖屏切换时重新限制缩放和位移，短边居中', () => {
  expect(boundedScale(0.5, 0.4)).toBe(1);
  expect(boundedScale(10, 0.8)).toBe(5);
  expect(boundedOffset(180, dragLimit(1000, 400, 0.8))).toBe(180);
  expect(boundedOffset(180, dragLimit(1000, 800, 0.8))).toBe(0);
  expect(boundedOffset(-180, dragLimit(1000, 600, 0.8))).toBe(-100);
});

it('仅适配比例下的单指横滑可翻页', () => {
  expect(swipeDirection(-48, 0, 1, false)).toBe(1);
  expect(swipeDirection(48, 0, 1, false)).toBe(-1);
  expect(swipeDirection(47, 0, 1, false)).toBe(0);
  expect(swipeDirection(100, 80, 1, false)).toBe(0);
  expect(swipeDirection(120, 0, 1.1, false)).toBe(0);
  expect(swipeDirection(120, 0, 1, true)).toBe(0);
});
