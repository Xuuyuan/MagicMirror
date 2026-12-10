/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AnswerSheets from '../../app/answer-sheets';
import ExamPapers from '../../app/exam-papers';
import type { AnswerSheet, AuthSession, SheetArchiveState } from '../domain/models';
import type { ScoreProvider } from '../providers/types';
import { accountQueryKeys } from '../services/queries';
import {
  archivedSheetColdMessage,
  archivedSheetDeepMessage,
  archivedSheetMessage,
  archivedSheetRestoringMessage,
} from '../services/sheet-messages';

type Root = { render: (element: ReactNode) => void; unmount: () => void };
const { createRoot } = jest.requireActual<{ createRoot: (element: Element) => Root }>(
  'react-dom/client',
);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mockParams: { accountId: string; examId: string; subjectId?: string; reportId?: string } = {
  accountId: 'fictional-account',
  examId: 'fictional-exam',
  subjectId: 'fictional-subject',
};
const mockGetAnswerSheets = jest.fn<Promise<AnswerSheet[]>, unknown[]>();
const mockGetPaperImages = jest.fn<Promise<AnswerSheet[]>, unknown[]>();
const mockGetSheetArchiveState = jest.fn<Promise<SheetArchiveState>, unknown[]>();
const mockRestoreSheetArchive = jest.fn<Promise<void>, unknown[]>();
const mockImageErrorCallbacks = new Map<string, (message?: string) => void>();
const mockImageLoadCallbacks = new Map<string, () => void>();
let mockWindowStart = 0;
const mockProvider = {
  getExamResult: async () => ({ examId: mockParams.examId, examName: '虚构考试', subjects: [] }),
  getAnswerSheets: mockGetAnswerSheets,
  getPaperImages: mockGetPaperImages,
  getSheetArchiveState: mockGetSheetArchiveState,
  restoreSheetArchive: mockRestoreSheetArchive,
};
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams }));
jest.mock('../accounts-context', () => ({
  useAccounts: () => ({ accounts: [{ id: 'fictional-account', revision: 'r1' }] }),
}));
jest.mock('../services/accounts', () => ({
  withAccount: (
    _id: string,
    operation: (provider: ScoreProvider, session: AuthSession, signal?: AbortSignal) => unknown,
    signal?: AbortSignal,
  ) =>
    operation(
      mockProvider as unknown as ScoreProvider,
      { accessToken: 'fictional' } as AuthSession,
      signal,
    ),
}));
jest.mock('react-native', () => ({
  FlatList: ({
    data,
    keyExtractor,
    renderItem,
    initialNumToRender,
    ListEmptyComponent,
  }: {
    data: AnswerSheet[];
    keyExtractor: (item: AnswerSheet) => string;
    renderItem: (info: { item: AnswerSheet; index: number }) => ReactNode;
    initialNumToRender: number;
    ListEmptyComponent: ReactNode;
  }) => (
    <section>
      {data.length
        ? data
            .slice(mockWindowStart, mockWindowStart + initialNumToRender)
            .map((item, offset) => (
              <div key={keyExtractor(item)}>
                {renderItem({ item, index: mockWindowStart + offset })}
              </div>
            ))
        : ListEmptyComponent}
    </section>
  ),
  Pressable: ({
    children,
    onPress,
    onLongPress,
    accessibilityRole,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    onLongPress: () => void;
    accessibilityRole?: string;
    accessibilityLabel?: string;
  }) => (
    <div
      data-pressable
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      onClick={onPress}
      onContextMenu={onLongPress}
    >
      {children}
    </div>
  ),
}));
jest.mock('react-native-paper', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Button: ({
    children,
    onPress,
    loading,
    disabled,
  }: {
    children: ReactNode;
    onPress: () => void;
    loading?: boolean;
    disabled?: boolean;
  }) => (
    <button onClick={onPress} aria-busy={loading} disabled={disabled}>
      {children}
    </button>
  ),
}));
jest.mock('../ui', () => ({
  Screen: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  Header: ({ title }: { title: string }) => <h1>{title}</h1>,
  Body: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  Card: ({ children }: { children: ReactNode }) => <article>{children}</article>,
  LoadingState: ({ label }: { label: string }) => <p>{label}</p>,
  ErrorCard: ({
    error,
    retry,
    accountId,
  }: {
    error: Error;
    retry: () => void;
    accountId: string;
  }) => (
    <button data-account={accountId} onClick={retry}>
      {error.message}
    </button>
  ),
  // Native gesture recognition is unchanged; exercise the callback wired to it.
  useDoubleTap: (callback: (sheet: AnswerSheet) => void) => callback,
}));
jest.mock('../sheet-image', () => ({
  AdaptiveSheetImage: ({
    sheet,
    reloadKey,
    onError,
    onLoaded,
    shouldForceRefresh,
  }: {
    sheet: AnswerSheet;
    reloadKey: number;
    onError: (message?: string) => void;
    onLoaded?: () => void;
    shouldForceRefresh?: () => boolean;
  }) => {
    mockImageErrorCallbacks.set(sheet.url, onError);
    if (onLoaded) mockImageLoadCallbacks.set(sheet.url, onLoaded);
    return (
      <img
        alt={sheet.subject}
        src={sheet.url}
        data-headers={JSON.stringify(sheet.headers)}
        data-reload-key={reloadKey}
        data-force-refresh={shouldForceRefresh?.()}
        onError={() => onError()}
        onLoad={onLoaded}
      />
    );
  },
  SheetViewerModal: ({
    sheets,
    initialIndex = 0,
    onDismiss,
    onLongPress,
  }: {
    sheets?: AnswerSheet[];
    initialIndex?: number;
    onDismiss: () => void;
    onLongPress: (sheet: AnswerSheet) => void;
  }) => {
    const sheet = sheets?.[initialIndex];
    return sheet ? (
      <aside data-viewer={sheet.url}>
        <button onClick={onDismiss}>关闭预览</button>
        <button onClick={() => onLongPress(sheet)}>预览长按</button>
      </aside>
    ) : null;
  },
}));
jest.mock('../sheet-actions', () => ({
  SheetActionsSheet: ({ sheet, onDismiss }: { sheet?: AnswerSheet; onDismiss: () => void }) =>
    sheet ? (
      <aside data-actions={sheet.url}>
        <button onClick={onDismiss}>关闭菜单</button>
      </aside>
    ) : null,
}));

const sheets: AnswerSheet[] = [1, 2].map((page) => ({
  subject: '虚构科目',
  url: `https://example.invalid/answer-${page}.png`,
  watermarked: false,
  headers: { Referer: 'https://example.invalid' },
}));
const papers = sheets.map((sheet) => ({ ...sheet, url: sheet.url.replace('answer', 'paper') }));
const routes = [
  {
    Page: AnswerSheets,
    title: '答题卡',
    empty: '平台未提供本场考试的答题卡。',
    refresh: '重新获取答题卡',
    fetch: mockGetAnswerSheets,
    other: mockGetPaperImages,
    data: sheets,
    key: accountQueryKeys.sheets,
  },
  {
    Page: ExamPapers,
    title: '试卷原卷',
    empty: '原卷为联考/学校管理员上传。\n若管理员未上传，无法在此查看。',
    refresh: '重新获取原卷',
    fetch: mockGetPaperImages,
    other: mockGetAnswerSheets,
    data: papers,
    key: accountQueryKeys.papers,
  },
];
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
beforeEach(() => {
  mockWindowStart = 0;
  mockImageErrorCallbacks.clear();
  mockImageLoadCallbacks.clear();
  mockParams.subjectId = 'fictional-subject';
  mockParams.reportId = undefined;
  mockGetAnswerSheets.mockReset().mockResolvedValue(sheets);
  mockGetPaperImages.mockReset().mockResolvedValue(papers);
  mockGetSheetArchiveState.mockReset().mockResolvedValue({ tier: 'cold', restoring: false });
  mockRestoreSheetArchive.mockReset().mockResolvedValue(undefined);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
});
async function render(Page: () => ReactNode) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    ),
  );
}
async function waitFor(check: () => void) {
  for (let attempt = 0; attempt < 30; attempt++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    try {
      check();
      return;
    } catch (error) {
      if (attempt === 29) throw error;
    }
  }
}
async function click(text: string) {
  const button = Array.from(container.querySelectorAll('button')).find(
    (item) => item.textContent === text,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
async function failImage(index: number) {
  await act(async () => container.querySelectorAll('img')[index].dispatchEvent(new Event('error')));
}

function waitForSheets() {
  let resolve!: (sheets: AnswerSheet[]) => void;
  const promise = new Promise<AnswerSheet[]>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe.each(routes)('$title', (route) => {
  it('科目缺失时显示原提示且不发起图片请求', async () => {
    mockParams.subjectId = undefined;
    await render(route.Page);
    expect(container.textContent).toContain(`请从单科详情进入${route.title}。`);
    expect(route.fetch).not.toHaveBeenCalled();
  });
  it('保留加载状态和空数据文案', async () => {
    let resolve!: (value: AnswerSheet[]) => void;
    route.fetch.mockReturnValueOnce(
      new Promise<AnswerSheet[]>((done) => {
        resolve = done;
      }),
    );
    await render(route.Page);
    expect(container.textContent).toContain(`正在加载${route.title}…`);
    await act(async () => resolve([]));
    await waitFor(() => expect(container.textContent).toContain(route.empty));
  });
  it('查询失败可按账号重试，保留单页标题', async () => {
    route.fetch
      .mockRejectedValueOnce(new Error('虚构请求失败'))
      .mockResolvedValueOnce([route.data[0]]);
    await render(route.Page);
    await waitFor(() => expect(container.textContent).toContain('虚构请求失败'));
    expect(container.querySelector('[data-account]')?.getAttribute('data-account')).toBe(
      mockParams.accountId,
    );
    await click('虚构请求失败');
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(1));
    expect(container.querySelector('article')?.textContent).toBe('虚构科目');
    expect(route.fetch).toHaveBeenCalledTimes(2);
  });
  it('使用独立查询键并传递图片请求头及原有无障碍标签', async () => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    expect(container.querySelector('h1')?.textContent).toBe(route.title);
    expect(container.textContent).toContain('虚构科目（第 2 页）');
    expect(route.other).not.toHaveBeenCalled();
    expect(
      client.getQueryData(
        route.key(mockParams.accountId, 'r1', mockParams.examId, mockParams.subjectId!),
      ),
    ).toEqual(route.data);
    expect(container.querySelector('img')?.getAttribute('data-headers')).toBe(
      JSON.stringify(route.data[0].headers),
    );
    expect(container.querySelector('[data-pressable]')?.getAttribute('aria-label')).toBe(
      route.Page === ExamPapers ? '查看第 1 页原卷' : null,
    );
  });
  it('连接预览、长按菜单及关闭回调，预览正常图片不会清除其他图片错误', async () => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await failImage(0);
    expect(container.querySelectorAll('button')).toHaveLength(1);
    const pressable = container.querySelectorAll('[data-pressable]')[1];
    await act(async () => pressable.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(container.querySelector('[data-viewer]')?.getAttribute('data-viewer')).toBe(
      route.data[1].url,
    );
    expect(container.textContent).toContain('图片链接可能已过期');
    await click('预览长按');
    expect(container.querySelector('[data-actions]')?.getAttribute('data-actions')).toBe(
      route.data[1].url,
    );
    await click('关闭菜单');
    await click('关闭预览');
    expect(container.querySelector('[data-viewer]')).toBeNull();
    await act(async () =>
      pressable.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })),
    );
    expect(container.querySelector('[data-actions]')?.getAttribute('data-actions')).toBe(
      route.data[1].url,
    );
  });
  it('冷归档显示恢复按钮，点击后才触发恢复并显示恢复中', async () => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await act(async () => mockImageErrorCallbacks.get(route.data[0].url)!(archivedSheetMessage));
    await waitFor(() => expect(container.textContent).toContain(archivedSheetColdMessage));
    const cards = container.querySelectorAll('article');
    expect(cards).toHaveLength(1);
    expect(cards[0].textContent).toContain('第 1 页');
    expect(cards[0].querySelector('img')).toBeNull();
    expect(container.textContent?.split(archivedSheetColdMessage)).toHaveLength(2);
    expect(container.textContent).not.toContain('图片链接可能已过期');
    expect(mockGetSheetArchiveState).toHaveBeenCalledTimes(1);
    expect(mockRestoreSheetArchive).not.toHaveBeenCalled();
    await click('恢复');
    expect(mockRestoreSheetArchive).toHaveBeenCalledTimes(1);
    expect(mockRestoreSheetArchive.mock.calls[0][1]).toBe(mockParams.examId);
    expect(mockRestoreSheetArchive.mock.calls[0][2]).toBe(mockParams.subjectId);
    await waitFor(() => expect(container.textContent).toContain(archivedSheetRestoringMessage));
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });
  it('深归档只提示联系官方客服，不提供恢复按钮', async () => {
    mockGetSheetArchiveState.mockResolvedValue({ tier: 'deep', restoring: false });
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await act(async () => mockImageErrorCallbacks.get(route.data[0].url)!(archivedSheetMessage));
    await waitFor(() => expect(container.textContent).toContain(archivedSheetDeepMessage));
    expect(container.textContent).not.toContain(archivedSheetColdMessage);
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });
  it('平台返回恢复中时不重复提供恢复按钮', async () => {
    mockGetSheetArchiveState.mockResolvedValue({ tier: 'cold', restoring: true });
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await act(async () => mockImageErrorCallbacks.get(route.data[0].url)!(archivedSheetMessage));
    await waitFor(() => expect(container.textContent).toContain(archivedSheetRestoringMessage));
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(mockRestoreSheetArchive).not.toHaveBeenCalled();
  });
  it('平台下发剩余秒数时显示具体剩余时间', async () => {
    mockGetSheetArchiveState.mockResolvedValue({
      tier: 'cold',
      restoring: true,
      remainingSeconds: 19767,
    });
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await act(async () => mockImageErrorCallbacks.get(route.data[0].url)!(archivedSheetMessage));
    await waitFor(() => expect(container.textContent).toContain('5 小时 29 分钟'));
    expect(container.textContent).not.toContain('系统约需 6 小时');
  });
  it('恢复提交后立即退出再进入，直接显示恢复中且不重复询问旧状态', async () => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await act(async () => mockImageErrorCallbacks.get(route.data[0].url)!(archivedSheetMessage));
    await waitFor(() => expect(container.textContent).toContain(archivedSheetColdMessage));
    await click('恢复');
    await waitFor(() => expect(container.textContent).toContain(archivedSheetRestoringMessage));
    await act(async () => root.unmount());
    container.remove();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await act(async () => mockImageErrorCallbacks.get(route.data[0].url)!(archivedSheetMessage));
    await waitFor(() => expect(container.textContent).toContain(archivedSheetRestoringMessage));
    expect(mockGetSheetArchiveState).toHaveBeenCalledTimes(1);
    expect(mockRestoreSheetArchive).toHaveBeenCalledTimes(1);
  });
  it('重新获取时清除提示、更新下载刷新标识并使用新链接', async () => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await failImage(0);
    const next = route.data.map((sheet) => ({ ...sheet, url: `${sheet.url}?renewed=1` }));
    const response = waitForSheets();
    route.fetch.mockReturnValueOnce(response.promise);
    await click(route.refresh);
    await waitFor(() => expect(route.fetch).toHaveBeenCalledTimes(2));
    expect(container.querySelector('img')?.getAttribute('src')).toBe(route.data[0].url);
    expect(container.querySelector('img')?.getAttribute('data-reload-key')).toBe('0');
    expect(container.textContent).toContain('图片链接可能已过期');
    await click(route.refresh);
    expect(route.fetch).toHaveBeenCalledTimes(2);
    await act(async () => response.resolve(next));
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('src')).toBe(next[0].url),
    );
    expect(container.textContent).not.toContain('图片链接可能已过期');
    expect(container.querySelector('img')?.getAttribute('data-reload-key')).toBe('1');
    expect(container.querySelector('img')?.getAttribute('data-force-refresh')).toBe('false');
    expect(route.fetch).toHaveBeenCalledTimes(2);
  });
  it.each([0, 1])('仅第 %s 张失败时显示错误，列表重排后仍跟随对应图片', async (index) => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await failImage(index);
    await failImage(index);
    const cards = container.querySelectorAll('article');
    expect(cards[index].textContent).toContain('图片链接可能已过期');
    expect(cards[1 - index].textContent).not.toContain('图片链接可能已过期');
    expect(container.querySelectorAll('button')).toHaveLength(1);
    await act(async () => {
      client.setQueryData(
        route.key(mockParams.accountId, 'r1', mockParams.examId, mockParams.subjectId!),
        [...route.data].reverse(),
      );
    });
    await waitFor(() => {
      const reordered = container.querySelectorAll('article');
      expect(reordered[1 - index].textContent).toContain('图片链接可能已过期');
      expect(reordered[index].textContent).not.toContain('图片链接可能已过期');
    });
  });
  it('多张图片失败可分别提示，预览其中一张仅清除该张提示', async () => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    await failImage(0);
    await failImage(1);
    expect(container.querySelectorAll('button')).toHaveLength(2);
    await act(async () => {
      container
        .querySelector('[data-pressable]')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelectorAll('article')[0].textContent).not.toContain(
      '图片链接可能已过期',
    );
    expect(container.querySelectorAll('article')[1].textContent).toContain('图片链接可能已过期');
  });
  it('重新获取同一链接也会刷新全部图片，忽略上一轮迟到的失败回调', async () => {
    await render(route.Page);
    await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
    const previousFailure = mockImageErrorCallbacks.get(route.data[0].url)!;
    const previousLoad = mockImageLoadCallbacks.get(route.data[0].url)!;
    await failImage(0);
    await failImage(1);
    await click(route.refresh);
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('data-reload-key')).toBe('1'),
    );
    expect(route.fetch).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('图片链接可能已过期');
    for (const image of container.querySelectorAll('img')) {
      expect(image.getAttribute('data-reload-key')).toBe('1');
      expect(image.getAttribute('data-force-refresh')).toBe('true');
    }
    await act(async () => previousFailure());
    expect(container.textContent).not.toContain('图片链接可能已过期');
    await failImage(0);
    await act(async () => previousLoad());
    expect(container.querySelectorAll('article')[0].textContent).toContain('图片链接可能已过期');
    expect(container.querySelectorAll('article')[1].textContent).not.toContain(
      '图片链接可能已过期',
    );
  });
});

it('滚回已重新加载成功的图片后只清除该图片的失败提示', async () => {
  const longPaper = Array.from({ length: 6 }, (_, index) => ({
    ...papers[0],
    url: `https://example.invalid/paper-${index + 1}.png`,
  }));
  mockGetPaperImages.mockResolvedValue(longPaper);
  await render(ExamPapers);
  await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(3));
  await failImage(0);
  await failImage(1);
  expect(container.querySelectorAll('button')).toHaveLength(2);

  mockWindowStart = 3;
  await render(ExamPapers);
  expect(container.querySelector('img')?.getAttribute('src')).toBe(longPaper[3].url);
  mockWindowStart = 0;
  await render(ExamPapers);
  await act(async () => container.querySelector('img')!.dispatchEvent(new Event('load')));

  const cards = container.querySelectorAll('article');
  expect(cards[0].textContent).not.toContain('图片链接可能已过期');
  expect(cards[1].textContent).toContain('图片链接可能已过期');
});

it('同一 URL 更换请求头后忽略旧来源迟到的成功与失败', async () => {
  await render(AnswerSheets);
  await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
  const url = sheets[0].url;
  const previousLoad = mockImageLoadCallbacks.get(url)!;
  const previousFailure = mockImageErrorCallbacks.get(url)!;
  await failImage(0);

  const headers = { Referer: 'https://example.invalid/next-report' };
  await act(async () => {
    client.setQueryData(
      accountQueryKeys.sheets(mockParams.accountId, 'r1', mockParams.examId, mockParams.subjectId),
      [{ ...sheets[0], headers }, sheets[1]],
    );
  });
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('data-headers')).toBe(
      JSON.stringify(headers),
    ),
  );
  expect(container.querySelectorAll('article')[0].textContent).not.toContain('图片链接可能已过期');
  await failImage(0);
  await act(async () => previousLoad());
  expect(container.querySelectorAll('article')[0].textContent).toContain('图片链接可能已过期');
  await act(async () => container.querySelector('img')!.dispatchEvent(new Event('load')));
  await act(async () => previousFailure(archivedSheetMessage));
  expect(container.querySelectorAll('img')).toHaveLength(2);
  expect(container.querySelectorAll('article')[0].textContent).not.toContain('图片链接可能已过期');
});

it('只加载窗口内的扫描件，后续页仍按原页号预览和打开长按菜单', async () => {
  const longPaper = Array.from({ length: 10 }, (_, index) => ({
    ...papers[0],
    url: `https://example.invalid/paper-${index + 1}.png`,
  }));
  mockGetPaperImages.mockResolvedValue(longPaper);
  await render(ExamPapers);
  await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(3));
  expect(mockImageErrorCallbacks.size).toBe(3);
  await failImage(0);
  await click('重新获取原卷');
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('data-force-refresh')).toBe('true'),
  );
  await act(async () => container.querySelector('img')!.dispatchEvent(new Event('load')));

  mockWindowStart = 6;
  await render(ExamPapers);
  const page = container.querySelector('[aria-label="查看第 7 页原卷"]')!;
  expect(page.querySelector('img')?.getAttribute('src')).toBe(longPaper[6].url);
  await act(async () => page.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(container.querySelector('[data-viewer]')?.getAttribute('data-viewer')).toBe(
    longPaper[6].url,
  );
  await click('关闭预览');
  await act(async () => page.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
  expect(container.querySelector('[data-actions]')?.getAttribute('data-actions')).toBe(
    longPaper[6].url,
  );
  await click('关闭菜单');

  mockWindowStart = 0;
  await render(ExamPapers);
  expect(container.querySelector('img')?.getAttribute('data-reload-key')).toBe('1');
  expect(container.querySelector('img')?.getAttribute('data-force-refresh')).toBe('false');
});

it('切换报告时忽略前一份报告正在重新获取的结果', async () => {
  await render(AnswerSheets);
  await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
  await failImage(0);
  const response = waitForSheets();
  mockGetAnswerSheets.mockReturnValueOnce(response.promise);
  await click('重新获取答题卡');
  await waitFor(() => expect(mockGetAnswerSheets).toHaveBeenCalledTimes(2));

  mockParams.reportId = 'other-report';
  mockGetAnswerSheets.mockResolvedValueOnce([
    { ...sheets[0], url: 'https://example.invalid/other.png' },
  ]);
  await render(AnswerSheets);
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      'https://example.invalid/other.png',
    ),
  );
  await act(async () =>
    response.resolve([{ ...sheets[0], url: 'https://example.invalid/late.png' }]),
  );
  expect(container.querySelector('img')?.getAttribute('src')).toBe(
    'https://example.invalid/other.png',
  );
  expect(container.querySelector('img')?.getAttribute('data-reload-key')).toBe('0');
});

it('重新获取被取消时保留原加载轮次，再点仍能重新获取', async () => {
  await render(AnswerSheets);
  await waitFor(() => expect(container.querySelectorAll('img')).toHaveLength(2));
  await failImage(0);
  const response = waitForSheets();
  mockGetAnswerSheets.mockReturnValueOnce(response.promise);
  await click('重新获取答题卡');
  await waitFor(() => expect(mockGetAnswerSheets).toHaveBeenCalledTimes(2));
  await act(async () =>
    client.cancelQueries({
      queryKey: accountQueryKeys.sheets(
        mockParams.accountId,
        'r1',
        mockParams.examId,
        mockParams.subjectId,
      ),
    }),
  );
  await act(async () => response.resolve(sheets));
  expect(container.querySelector('img')?.getAttribute('data-reload-key')).toBe('0');
  expect(container.textContent).toContain('图片链接可能已过期');
  await click('重新获取答题卡');
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('data-reload-key')).toBe('1'),
  );
  expect(mockGetAnswerSheets).toHaveBeenCalledTimes(3);
});

it('恢复申请进行中双击和切换至另一画廊都不会重复提交', async () => {
  let finish!: () => void;
  mockRestoreSheetArchive.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await render(AnswerSheets);
  await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
  await act(async () => mockImageErrorCallbacks.get(sheets[0].url)!(archivedSheetMessage));
  await waitFor(() => expect(container.textContent).toContain(archivedSheetColdMessage));
  const restore = [...container.querySelectorAll('button')].find(
    ({ textContent }) => textContent === '恢复',
  )!;
  await act(async () => {
    restore.click();
    restore.click();
  });
  expect(mockRestoreSheetArchive).toHaveBeenCalledTimes(1);

  await render(ExamPapers);
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('src')).toBe(papers[0].url),
  );
  await act(async () => mockImageErrorCallbacks.get(papers[0].url)!(archivedSheetMessage));
  await waitFor(() => expect(container.textContent).toContain('正在提交恢复申请…'));
  expect(container.querySelectorAll('button')).toHaveLength(0);
  expect(mockRestoreSheetArchive).toHaveBeenCalledTimes(1);

  await act(async () => finish());
  await waitFor(() => expect(container.textContent).toContain(archivedSheetRestoringMessage));
});

it('在两个路由之间切换时，原卷与答题卡缓存互不覆盖', async () => {
  await render(AnswerSheets);
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('src')).toBe(sheets[0].url),
  );
  await render(ExamPapers);
  await waitFor(() =>
    expect(container.querySelector('img')?.getAttribute('src')).toBe(papers[0].url),
  );
  await render(AnswerSheets);
  expect(container.querySelector('img')?.getAttribute('src')).toBe(sheets[0].url);
  expect(mockGetAnswerSheets).toHaveBeenCalledTimes(1);
  expect(mockGetPaperImages).toHaveBeenCalledTimes(1);
});

it('账号查询被移除后，迟到的恢复结果不会重建旧缓存', async () => {
  let finish!: () => void;
  mockRestoreSheetArchive.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const key = accountQueryKeys.sheetArchive(
    mockParams.accountId,
    'r1',
    mockParams.examId,
    mockParams.subjectId!,
  );
  await render(AnswerSheets);
  await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
  await act(async () => mockImageErrorCallbacks.get(sheets[0].url)!(archivedSheetMessage));
  await waitFor(() => expect(container.textContent).toContain(archivedSheetColdMessage));
  await click('恢复');
  await act(async () => root.render(null));
  client.removeQueries({ queryKey: key });
  await act(async () => finish());
  await waitFor(() => expect(client.isMutating({ mutationKey: key })).toBe(0));
  expect(client.getQueryState(key)).toBeUndefined();
});

it('提交成功时取消尚未完成的旧状态查询，避免它覆盖恢复中提示', async () => {
  let finishRestore!: () => void;
  let finishState!: (state: SheetArchiveState) => void;
  mockRestoreSheetArchive.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finishRestore = resolve;
    }),
  );
  const key = accountQueryKeys.sheetArchive(
    mockParams.accountId,
    'r1',
    mockParams.examId,
    mockParams.subjectId!,
  );
  await render(AnswerSheets);
  await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
  await act(async () => mockImageErrorCallbacks.get(sheets[0].url)!(archivedSheetMessage));
  await waitFor(() => expect(container.textContent).toContain(archivedSheetColdMessage));
  await click('恢复');
  mockGetSheetArchiveState.mockReturnValueOnce(
    new Promise<SheetArchiveState>((resolve) => {
      finishState = resolve;
    }),
  );
  await act(async () => {
    void client.refetchQueries({ queryKey: key, exact: true });
  });
  await waitFor(() => expect(mockGetSheetArchiveState).toHaveBeenCalledTimes(2));
  await act(async () => finishRestore());
  await waitFor(() => expect(container.textContent).toContain(archivedSheetRestoringMessage));
  await act(async () => finishState({ tier: 'cold', restoring: false }));
  expect(client.getQueryData(key)).toEqual({ tier: 'cold', restoring: true });
});
