export function boundedScale(scale: number, fit: number) {
  'worklet';
  return Math.max(1, Math.min(scale, 4 * Math.max(1, 1 / fit)));
}

export function dragLimit(size: number, viewport: number, scale: number) {
  'worklet';
  return Math.max(0, (size * scale - viewport) / 2);
}

export function boundedOffset(offset: number, limit: number) {
  'worklet';
  return limit === 0 ? 0 : Math.max(-limit, Math.min(limit, offset));
}

// Focal coordinates are relative to the centre of the viewport.
export function pinchOffset(
  offset: number,
  from: number,
  to: number,
  ratio: number,
  limit: number,
) {
  'worklet';
  return boundedOffset(to - (from - offset) * ratio, limit);
}

export function swipeDirection(dx: number, dy: number, scale: number, multi: boolean): -1 | 0 | 1 {
  'worklet';
  if (multi || scale > 1 || Math.abs(dx) < 48 || Math.abs(dx) <= 1.25 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}
