import type { ExamPage, ExamSummary } from '@/src/domain/models';

export function mergeExamPages(pages: ExamSummary[][]): ExamSummary[] {
  const examsById = new Map<string, ExamSummary>();
  for (const page of pages) {
    for (const exam of page) examsById.set(exam.id, exam);
  }
  return [...examsById.values()];
}

export function nextExamPageOffset(
  lastPage: ExamPage,
  pages: ExamSummary[][],
  lastOffset: number,
): number | undefined {
  if (!lastPage.length || lastPage.hasNextPage === false) return undefined;
  const unreadIds = new Set(lastPage.map((exam) => exam.id));
  for (let pageIndex = pages.length - 2; pageIndex >= 0; pageIndex -= 1) {
    for (const exam of pages[pageIndex]) {
      unreadIds.delete(exam.id);
      if (!unreadIds.size) return undefined;
    }
  }
  return lastOffset + lastPage.length;
}
