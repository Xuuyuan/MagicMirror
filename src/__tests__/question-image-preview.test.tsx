/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { QuestionImagePreview, type QuestionImageSelection } from '../question-image-preview';
import type { AnswerSheet, AuthSession, ExamResult } from '../domain/models';
import type { ScoreProvider } from '../providers/types';

let mockOptions: {
  enabled: boolean;
  queryFn: (context: { signal: AbortSignal }) => Promise<AnswerSheet[]>;
};
let mockData: AnswerSheet[] | undefined;
let mockError: Error | undefined;
let mockFetchStatus: 'idle' | 'paused' | 'fetching' = 'idle';
const mockGetQueryData = jest.fn();
const mockGetQueryState = jest.fn();
const mockPlural = jest.fn();
const mockSingle = jest.fn();
const mockSession = { providerId: 'fictional', accountId: 'fictional-account' } as AuthSession;
const mockProvider: Pick<ScoreProvider, 'getQuestionAnswerSheets' | 'getQuestionAnswerSheet'> = {};
jest.mock('@tanstack/react-query', () => ({
  useQuery: (options: typeof mockOptions) => {
    mockOptions = options;
    return { data: mockData, error: mockError, fetchStatus: mockFetchStatus };
  },
  useQueryClient: () => ({ getQueryData: mockGetQueryData, getQueryState: mockGetQueryState }),
}));
jest.mock('../services/accounts', () => ({
  withAccount: (
    _accountId: string,
    callback: (provider: typeof mockProvider, session: AuthSession, signal: AbortSignal) => unknown,
    signal: AbortSignal,
  ) => callback(mockProvider, mockSession, signal),
}));
jest.mock('../providers/registry', () => ({}));
jest.mock('../storage/accounts', () => ({}));
jest.mock('../sheet-image', () => {
  const { archivedSheetMessage } = jest.requireActual<{
    archivedSheetMessage: string;
  }>('../services/sheet-messages');
  return {
    SheetViewerModal: ({
      sheets,
      onImageError,
    }: {
      sheets: AnswerSheet[];
      onImageError?: (message: string) => void;
    }) => (
      <div data-regions={sheets.length} data-url={sheets[0]?.url}>
        <button onClick={() => onImageError?.(archivedSheetMessage)}>归档</button>
      </div>
    ),
  };
});
jest.mock('../sheet-archive', () => ({
  SheetArchiveNotice: () => <div data-archive-notice />,
}));
jest.mock('react-native', () => ({
  Modal: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    onPress,
    accessibilityLabel,
  }: {
    onPress: () => void;
    accessibilityLabel: string;
  }) => <button aria-label={accessibilityLabel} onClick={onPress} />,
  StyleSheet: { absoluteFill: {} },
}));
jest.mock('../ui', () => ({
  Card: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ErrorCard: () => <div data-error />,
  LoadingState: () => null,
}));
const { createRoot } = jest.requireActual<{
  createRoot: (element: Element) => { render: (element: ReactNode) => void; unmount: () => void };
}>('react-dom/client');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const sheet: AnswerSheet = {
  subject: '虚构科目',
  url: 'https://fictional.example/answer.jpg',
  watermarked: false,
};
const cached: ExamResult = { examId: 'fictional-exam', examName: '虚构考试', subjects: [] };
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  mockData = undefined;
  mockError = undefined;
  mockFetchStatus = 'idle';
  mockPlural.mockReset();
  mockSingle.mockReset();
  mockGetQueryData.mockReset().mockReturnValue(cached);
  mockGetQueryState.mockReset();
  mockProvider.getQuestionAnswerSheets = mockPlural;
  mockProvider.getQuestionAnswerSheet = mockSingle;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
async function render(
  selection?: QuestionImageSelection,
  revision: string | undefined = 'fictional-revision',
) {
  await act(async () =>
    root.render(
      <QuestionImagePreview
        selection={selection}
        accountId="fictional-account"
        revision={revision}
        examId="fictional-exam"
        subjectId="fictional-paper"
        headers={{ Cookie: 'fictional-cookie', Referer: 'https://fictional.example' }}
        onDismiss={jest.fn()}
        onLongPress={jest.fn()}
      />,
    ),
  );
}
const student: QuestionImageSelection = {
  question: { id: 'fictional-question', label: '作文' },
  kind: 'student',
};

it('forwards all regions, cached exam and cancellation to the plural provider method', async () => {
  const regions = [sheet, sheet, sheet];
  mockPlural.mockResolvedValue(regions);
  await render(student);
  const signal = new AbortController().signal;
  await expect(mockOptions.queryFn({ signal })).resolves.toBe(regions);
  expect(mockPlural).toHaveBeenCalledWith(
    mockSession,
    'fictional-exam',
    'fictional-paper',
    'fictional-question',
    cached,
    { signal },
  );
  expect(mockGetQueryData).toHaveBeenCalledWith([
    'account',
    'fictional-account',
    'fictional-revision',
    'result',
    'fictional-exam',
  ]);
  expect(mockSingle).not.toHaveBeenCalled();
  mockData = regions;
  await render(student);
  expect(container.querySelector('[data-regions="3"]')).not.toBeNull();
});
it('仅传递当前账号、考试和科目下仍有效的详情供题图定位', async () => {
  const detail = { subjectId: 'fictional-paper', subject: '虚构科目' };
  const fresh = {
    data: detail,
    status: 'success',
    fetchStatus: 'idle',
    dataUpdatedAt: Date.now(),
    isInvalidated: false,
  };
  mockPlural.mockResolvedValue([sheet]);
  await render(student);
  const signal = new AbortController().signal;
  for (const state of [
    fresh,
    { ...fresh, isInvalidated: true },
    { ...fresh, dataUpdatedAt: Date.now() - 60_000 },
    { ...fresh, fetchStatus: 'fetching' },
    { ...fresh, status: 'error' },
  ]) {
    mockGetQueryState.mockReturnValue(state);
    await mockOptions.queryFn({ signal });
    expect(mockPlural.mock.calls.at(-1)?.[5].cachedSubject).toBe(
      state === fresh ? detail : undefined,
    );
  }
  expect(mockGetQueryState).toHaveBeenCalledWith([
    'account',
    'fictional-account',
    'fictional-revision',
    'subject',
    'fictional-exam',
    'fictional-paper',
    undefined,
  ]);
});
it('重新核验本人作答时隐藏缓存图片，拒绝后显示错误', async () => {
  mockData = [sheet];
  for (const status of ['fetching', 'paused'] as const) {
    mockFetchStatus = status;
    await render(student);
    expect(container.querySelector('[data-regions]')).toBeNull();
  }
  mockFetchStatus = 'idle';
  mockError = new Error('denied');
  await render(student);
  expect(container.querySelector('[data-regions]')).toBeNull();
  expect(container.querySelector('[data-error]')).not.toBeNull();
});
it('switches an archived student image to the compact archive notice', async () => {
  mockData = [sheet];
  await render(student);
  expect(container.querySelector('[data-regions="1"]')).not.toBeNull();
  await act(async () => container.querySelector('button')!.click());
  expect(container.querySelector('[data-archive-notice]')).not.toBeNull();
  expect(container.querySelector('[data-regions]')).toBeNull();
});
it('tries the same image again after the archive notice is dismissed and the question reopened', async () => {
  mockData = [sheet];
  await render(student);
  await act(async () => container.querySelector('button')!.click());
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="关闭归档提示"]')!.click(),
  );
  await render();
  await render(student);
  expect(container.querySelector('[data-url]')?.getAttribute('data-url')).toBe(sheet.url);
  expect(container.querySelector('[data-archive-notice]')).toBeNull();
});
it('shows a new response instead of reusing the previous archive notice', async () => {
  mockData = [sheet];
  await render(student);
  await act(async () => container.querySelector('button')!.click());
  const newUrl = 'https://fictional.example/new-answer.jpg';
  mockData = [{ ...sheet, url: newUrl }];
  await render(student);
  expect(container.querySelector('[data-url]')?.getAttribute('data-url')).toBe(newUrl);
  expect(container.querySelector('[data-archive-notice]')).toBeNull();
});
it('preserves the legacy single-image method for existing providers', async () => {
  delete mockProvider.getQuestionAnswerSheets;
  mockSingle.mockResolvedValue(sheet);
  await render(student);
  const signal = new AbortController().signal;
  await expect(mockOptions.queryFn({ signal })).resolves.toEqual([sheet]);
  expect(mockSingle).toHaveBeenCalledWith(
    mockSession,
    'fictional-exam',
    'fictional-paper',
    'fictional-question',
    { signal },
  );
});
it('treats empty region results as unavailable without guessing a legacy fallback', async () => {
  mockPlural.mockResolvedValue([]);
  await render(student);
  // 继承 QueryClient 的 ProviderError.retryable 判定，缺图或无权限时不重试。
  expect(mockOptions).not.toHaveProperty('retry');
  await expect(mockOptions.queryFn({ signal: new AbortController().signal })).rejects.toMatchObject(
    { code: 'NOT_FOUND', retryable: false },
  );
  expect(mockSingle).not.toHaveBeenCalled();
});
it.each(['answer', 'stem'] as const)('keeps %s images and their existing headers', async (kind) => {
  await render({
    question: {
      ...student.question,
      providerContext: { correctAnswer: sheet.url, testImage: sheet.url },
    },
    kind,
  });
  await expect(mockOptions.queryFn({ signal: new AbortController().signal })).resolves.toEqual([
    {
      ...sheet,
      subject: '作文',
      subjectId: 'fictional-paper',
      headers: { Cookie: 'fictional-cookie', Referer: 'https://fictional.example' },
    },
  ]);
  expect(mockPlural).not.toHaveBeenCalled();
});
it.each(['answer', 'stem'] as const)(
  'drops report headers on cross-origin %s images',
  async (kind) => {
    const url = 'https://storage.example/fictional.jpg?signature=fictional';
    await render({
      question: {
        ...student.question,
        providerContext: {
          correctAnswer: url,
          testImage: url,
          downloadImageWithoutCredentials: 'true',
        },
      },
      kind,
    });
    const [image] = await mockOptions.queryFn({ signal: new AbortController().signal });
    expect(image.url).toBe(url);
    expect(image.headers).toBeUndefined();
    expect(image.downloadWithoutCredentials).toBe(true);
  },
);
it('does not enable a query without a selected question or an account revision', async () => {
  await render();
  expect(mockOptions.enabled).toBe(false);
  expect(container.textContent).toBe('');
  await render(student, '');
  expect(mockOptions.enabled).toBe(false);
});
