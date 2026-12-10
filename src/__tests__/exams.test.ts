import { mergeExamPages, nextExamPageOffset } from '@/src/services/exams';

const exam = (id: string) => ({ id, name: `考试-${id}` });
it('stops pagination on an empty page', () =>
  expect(nextExamPageOffset([], [[exam('1')], []], 1)).toBeUndefined());
it('stops pagination when the provider repeats exams from any previous page', () => {
  const page = [exam('1'), exam('2')];
  expect(nextExamPageOffset(page, [[exam('1')], [exam('2')], page], 2)).toBeUndefined();
});
it('advances by the returned page length, including its overlapping entries', () => {
  const page = [exam('1'), exam('2'), exam('2')];
  expect(nextExamPageOffset(page, [[exam('1')], page], 12)).toBe(15);
});
it('deduplicates exams while preserving the latest page value', () =>
  expect(
    mergeExamPages([[exam('1')], [{ ...exam('1'), name: '更新后的考试' }, exam('2')]]),
  ).toEqual([{ ...exam('1'), name: '更新后的考试' }, exam('2')]));
