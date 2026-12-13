/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { cleanupQueryPage, deferred, settle } from './query-test-utils';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ExamsHome from '../../app/(tabs)/index';
import { refreshChangedExamList } from '../services/exam-list';
import { ProviderError } from '../domain/models';
import type { ExamSummary, LocalAccount, StudentProfile } from '../domain/models';

type Root = { render: (node: ReactNode) => void; unmount: () => void };
const { createRoot } = jest.requireActual<{ createRoot: (element: Element) => Root }>(
  'react-dom/client',
);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const firstAccount: LocalAccount = {
  id: 'first',
  revision: 'r1',
  providerId: 'fictional-septnet',
  login: 'first',
  label: 'First',
};
const secondAccount = { ...firstAccount, id: 'second', revision: 'r2' };
const exam = { id: 'same-exam-id', name: '虚构考试', hasResult: false };
let mockActive = firstAccount;
const mockLoadExam = jest.fn();
const mockExamList = jest.fn();
const mockExtras = jest.fn();
const mockReadProfiles = jest.fn();
let mockSupportsExtras = false;
const mockUnclaimed = jest.fn();
let mockSupportsClaims = false;
let mockShowExamStudentName = true;
let mockProfiles: StudentProfile[] | undefined;
jest.mock('expo-router', () => ({ router: { push: jest.fn(), navigate: jest.fn() } }));
jest.mock('../accounts-context', () => ({
  useAccounts: () => ({ active: mockActive, accounts: [mockActive] }),
}));
jest.mock('../providers/registry', () => ({
  providerRegistry: {
    catalog: new Map([['fictional-septnet', { name: '虚构平台' }]]),
    get: () => ({
      metadata: { name: '虚构平台' },
      getExamExtras: mockSupportsExtras ? mockExtras : undefined,
      ...(mockSupportsClaims ? { getUnclaimedExams: () => [] } : {}),
      ...(mockProfiles ? { getProfiles: () => mockProfiles, selectProfile: () => undefined } : {}),
    }),
  },
}));
jest.mock('../services/accounts', () => ({
  withAccount: (
    accountId: string,
    operation: (provider: unknown, session: unknown, signal?: AbortSignal) => unknown,
    signal?: AbortSignal,
    expectedRevision?: string,
  ) =>
    operation(
      {
        getExamList: (_session: unknown, page: { offset: number }, options: unknown) =>
          mockExamList(accountId, page.offset, signal, options),
        getExamExtras: mockSupportsExtras ? mockExtras : undefined,
        loadExam: (_session: unknown, examId: string) =>
          mockLoadExam(accountId, expectedRevision, examId),
      },
      {},
      signal,
    ),
}));
jest.mock('../services/queries', () => ({
  accountQueryKeys: { exams: (id: string, revision: string) => ['account', id, revision, 'exams'] },
  academicYearsQueryOptions: () => ({
    queryKey: ['academic-years'],
    enabled: false,
    queryFn: async () => [],
  }),
  profilesQueryOptions: () => ({
    queryKey: ['profiles'],
    enabled: false,
    queryFn: mockReadProfiles,
  }),
  unclaimedExamsQueryOptions: () => ({ queryKey: ['unclaimed'], queryFn: () => mockUnclaimed() }),
}));
jest.mock('../academic-year-picker', () => ({ AcademicYearPicker: () => null }));
jest.mock('../services/exam-binding', () => ({ supportsExamBinding: () => false }));
jest.mock('../state/app', () => ({
  useAppStore: (select: (state: { debugMode: boolean; showExamStudentName: boolean }) => unknown) =>
    select({ debugMode: false, showExamStudentName: mockShowExamStudentName }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  return function MockMaterialCommunityIcon({ name }: { name: string }) {
    return <span data-icon={name} />;
  };
});
jest.mock('../bento', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    BentoCard: ({
      accessibilityLabel,
      children,
      disabled,
      onPress,
    }: {
      accessibilityLabel?: string;
      children?: ReactNode;
      disabled?: boolean;
      onPress?: () => void;
    }) =>
      onPress ? (
        <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
          {children}
        </button>
      ) : (
        <div>{children}</div>
      ),
    BottomSheet: ({
      visible,
      children,
      footer,
    }: {
      visible: boolean;
      children: ReactNode;
      footer?: ReactNode;
    }) =>
      visible ? (
        <>
          <div data-testid="account-list">{children}</div>
          <div data-testid="switcher-footer">{footer}</div>
        </>
      ) : null,
    EmptyState: Box,
    SkeletonBlock: () => null,
    StatusBanner: Box,
    useBentoTheme: () => ({
      dark: false,
      canvas: '#F6F7FA',
      card: '#FFFFFF',
      cardBorder: 'rgba(15, 23, 42, 0.08)',
      subtleSurface: '#F0F2F8',
      surfaceHigh: '#E6E9F2',
      text: '#1B1B1F',
      textMuted: '#45464F',
      accent: '#0856CF',
      onAccent: '#FFFFFF',
      accentContainer: '#DAE2FF',
      onAccentContainer: '#001847',
      secondaryContainer: '#DCE2F9',
      onSecondaryContainer: '#151B2C',
      tertiaryContainer: '#FED7F9',
      onTertiaryContainer: '#2B122B',
      good: '#2E7D32',
      goodBg: 'rgba(46, 125, 50, 0.11)',
      warn: '#B26A00',
      warnBg: 'rgba(249, 171, 0, 0.14)',
      bad: '#C62828',
      badBg: 'rgba(198, 40, 40, 0.11)',
    }),
  };
});
jest.mock('../ui', () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Badge: ({ label }: { label: string }) => <span>{label}</span>,
    Body: Box,
    Card: Box,
    Screen: Box,
    Header: ({ trailing }: { trailing?: ReactNode }) => <div>{trailing}</div>,
    ErrorCard: ({ error }: { error: Error }) => <div>{error.message}</div>,
    LoadingState: () => null,
    showToast: jest.fn(),
  };
});
jest.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children?: ReactNode }) => (
    <div data-testid="student-list">{children}</div>
  ),
  useWindowDimensions: () => ({ width: 360, height: 640 }),
  Pressable: ({
    accessibilityLabel,
    children,
    disabled,
    onPress,
  }: {
    accessibilityLabel: string;
    children: ReactNode;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  FlatList: ({
    data,
    renderItem,
    onRefresh,
    onViewableItemsChanged,
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    data: ExamSummary[];
    renderItem: (props: { item: ExamSummary }) => ReactNode;
    onRefresh: () => void;
    onViewableItemsChanged: (info: { viewableItems: { item: ExamSummary }[] }) => void;
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) => (
    <div>
      <button onClick={onRefresh}>模拟下拉刷新</button>
      <button
        onClick={() =>
          onViewableItemsChanged({ viewableItems: data.slice(-1).map((item) => ({ item })) })
        }
      >
        模拟滚到末页
      </button>
      {ListHeaderComponent}
      {data.map((item) => (
        <div key={item.id}>{renderItem({ item })}</div>
      ))}
      {ListFooterComponent}
    </div>
  ),
}));
jest.mock('react-native-paper', () => ({
  Appbar: { Action: () => null },
  Button: ({
    children,
    disabled,
    onPress,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  Menu: Object.assign(() => null, { Item: () => null }),
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

let client: QueryClient;
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  mockActive = firstAccount;
  mockSupportsClaims = false;
  mockSupportsExtras = false;
  mockExtras.mockReset();
  mockReadProfiles.mockReset().mockImplementation(async () => mockProfiles ?? []);
  mockShowExamStudentName = true;
  mockProfiles = undefined;
  mockLoadExam.mockReset().mockResolvedValue(undefined);
  mockExamList.mockReset().mockResolvedValue([exam]);
  mockUnclaimed.mockReset().mockResolvedValue([]);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => cleanupQueryPage(root, client, container));

async function render() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ExamsHome />
      </QueryClientProvider>,
    ),
  );
  await settle();
}

function button(label: string) {
  return [...container.querySelectorAll('button')].find(
    (item) => (item.getAttribute('aria-label') ?? item.textContent) === label,
  )!;
}

async function click(label: string) {
  await act(async () => button(label).click());
  await settle();
}

it('快捷切换的学生区固定在账号滚动区之外', async () => {
  mockShowExamStudentName = false;
  mockProfiles = [
    { id: 'fictional-a', displayName: '虚构学生甲' },
    { id: 'fictional-b', displayName: '虚构学生乙' },
  ];
  await render();
  expect(mockReadProfiles).not.toHaveBeenCalled();
  await click('切换账号或学生');
  expect(mockReadProfiles).toHaveBeenCalledTimes(1);
  const list = container.querySelector('[data-testid="account-list"]')!;
  const footer = container.querySelector('[data-testid="switcher-footer"]')!;
  expect(list.textContent).toContain('First');
  expect(list.textContent).not.toContain('当前账号绑定学生');
  expect(footer.textContent).toContain('当前账号绑定学生');
  expect(footer.textContent).toContain('管理全部账号');
  expect(footer.querySelector('[data-testid="student-list"]')?.textContent).toContain('虚构学生乙');
});

it('先展示考试，仅补开放考试的属性，切换账号取消旧请求并显示新账号认证错误', async () => {
  mockSupportsExtras = true;
  const pending = deferred<{ isUnion: boolean }>();
  mockExamList.mockResolvedValue([
    { ...exam, hasResult: true },
    { ...exam, id: 'closed' },
  ]);
  mockExtras
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new ProviderError('SESSION_EXPIRED', '登录已失效'));
  await render();
  expect(button(`查看${exam.name}`)).toBeDefined();
  expect(mockExamList.mock.calls[0][3]).toMatchObject({ deferExtras: true });
  expect(mockExtras).toHaveBeenCalledTimes(1);
  expect(mockExtras.mock.calls[0][1]).toBe(exam.id);
  const { signal } = mockExtras.mock.calls[0][2];
  mockActive = secondAccount;
  await render();
  await settle(() => pending.resolve({ isUnion: true }));
  expect(signal.aborted).toBe(true);
  expect(container.textContent).not.toContain('联考');
  expect(container.textContent).toContain('登录已失效');
  expect(button(`查看${exam.name}`)).toBeDefined();
});

it('首次没有徽标时，下拉刷新同一批考试可重新补取', async () => {
  mockSupportsExtras = true;
  mockExamList.mockResolvedValue([{ ...exam, hasResult: true }]);
  mockExtras.mockResolvedValueOnce({}).mockResolvedValueOnce({ isUnion: true });
  await render();
  expect(button(`查看${exam.name}`).textContent).not.toContain('联考');
  await click('模拟下拉刷新');
  await settle();
  expect(mockExtras).toHaveBeenCalledTimes(2);
  expect(button(`查看${exam.name}`).textContent).toContain('联考');
});

it('加载历史考试只重新读取目标页，补充徽标后保留其他分页', async () => {
  mockSupportsExtras = true;
  mockExtras.mockResolvedValue({ isUnion: false });
  const older = { ...exam, id: 'older', name: '历史考试' };
  await render();
  mockExamList.mockResolvedValueOnce([older]);
  await click('加载更多');
  await click('模拟滚到末页');
  mockExamList.mockResolvedValueOnce([
    { ...exam, id: 'oldest', name: '最早考试', hasResult: true },
  ]);
  await click('加载更多');
  mockExamList.mockResolvedValueOnce([{ ...older, hasResult: true }]);
  await click('加载历史考试');
  await settle();
  expect(mockExamList.mock.calls.map(([, offset]) => offset)).toEqual([0, 1, 2, 1]);
  expect(button('查看历史考试').textContent).toContain('校考');
  expect(button('查看最早考试')).toBeDefined();
  expect(mockExtras).toHaveBeenCalledTimes(1);
  await click('模拟滚到末页');
  await settle();
  expect(button('查看最早考试').textContent).toContain('校考');
  expect(mockExtras).toHaveBeenCalledTimes(2);
});

it('载入时考试位置变化则回到首页，认领刷新失败保留所有旧页', async () => {
  const older = { ...exam, id: 'older', name: '历史考试' };
  await render();
  mockExamList.mockResolvedValueOnce([older]);
  await click('加载更多');
  mockExamList.mockRejectedValueOnce(new Error('offline'));
  await act(async () => refreshChangedExamList(client, firstAccount.id, firstAccount.revision));
  await settle();
  expect(button('加载历史考试')).toBeDefined();
  expect(container.textContent).toContain('offline');
  mockExamList.mockResolvedValueOnce([exam]).mockResolvedValueOnce([{ ...older, hasResult: true }]);
  await click('加载历史考试');
  await settle();
  expect(mockExamList.mock.calls.map(([, offset]) => offset)).toEqual([0, 1, 0, 1, 0]);
  expect(button('查看历史考试')).toBeDefined();
  expect(container.textContent).not.toContain('offline');
});

it('按偏好在考试页右上角显示或隐藏学生名，保留账号备注', async () => {
  mockActive = {
    ...firstAccount,
    selectedProfile: { id: 'fictional-student', displayName: '虚构学生' },
  };
  await render();
  expect(button('切换账号或学生').textContent).toBe('First · 虚构学生');
  mockShowExamStudentName = false;
  await render();
  expect(button('切换账号或学生').textContent).toBe('First');
});

it('invalidates the request account after switching away from a pending exam load', async () => {
  const pending = deferred<void>();
  mockLoadExam.mockReturnValueOnce(pending.promise);
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  await render();
  await click(`加载${exam.name}`);
  expect(mockLoadExam).toHaveBeenCalledWith(firstAccount.id, firstAccount.revision, exam.id);
  mockActive = secondAccount;
  await render();
  expect(button(`加载${exam.name}`).disabled).toBe(false);
  await act(async () => pending.resolve());
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ['account', firstAccount.id, firstAccount.revision, 'exams'],
  });
});

it('切回过期的列表只刷新首页，失败能继续翻页，成功后从新首页翻页', async () => {
  const key = ['account', firstAccount.id, firstAccount.revision, 'exams'];
  const older = { ...exam, id: 'old', name: '历史考试' };
  const oldest = { ...exam, id: 'oldest', name: '更早考试' };
  const switchBack = async () => {
    mockActive = secondAccount;
    await render();
    await client.invalidateQueries({ queryKey: key });
    mockActive = firstAccount;
    await render();
    await settle();
  };
  await render();
  mockExamList.mockResolvedValueOnce([older]);
  await click('加载更多');
  mockExamList.mockResolvedValueOnce([exam]).mockRejectedValueOnce(new Error('offline'));
  await switchBack();
  expect(button('加载历史考试')).toBeDefined();
  mockExamList.mockResolvedValueOnce([oldest]);
  await click('加载更多');
  expect(button('加载更早考试')).toBeDefined();
  await switchBack();
  expect(container.textContent).not.toContain('历史考试');
  expect(container.textContent).not.toContain('更早考试');
  mockExamList.mockResolvedValueOnce([older]);
  await click('加载更多');
  expect(
    mockExamList.mock.calls.filter(([id]) => id === firstAccount.id).map(([, i]) => i),
  ).toEqual([0, 1, 0, 2, 0, 1]);
});

it('refreshes only page one and keeps history on failure', async () => {
  await render();
  mockExamList.mockResolvedValueOnce([{ ...exam, id: 'old', name: '历史考试' }]);
  await click('加载更多');
  await settle();
  expect(button('加载历史考试')).toBeDefined();
  mockExamList.mockRejectedValueOnce(new Error('offline'));
  await click('模拟下拉刷新');
  await settle();
  expect(button('加载历史考试')).toBeDefined();
  await click('模拟下拉刷新');
  await settle();
  expect(mockExamList.mock.calls.map(([, offset]) => offset)).toEqual([0, 1, 0, 0]);
  expect(container.textContent).not.toContain('历史考试');
});

it('keeps the page-one refresh in flight and skips unsupported claims', async () => {
  const pending = deferred<ExamSummary[]>();
  await render();
  const refreshCancelled = jest.fn();
  mockExamList.mockImplementationOnce((_id, _offset, signal: AbortSignal) => {
    signal.addEventListener('abort', refreshCancelled);
    return pending.promise;
  });
  await click('模拟下拉刷新');
  expect(button('加载更多').disabled).toBe(true);
  await click('加载更多');
  expect(mockExamList.mock.calls.map(([, offset]) => offset)).toEqual([0, 0]);
  expect(refreshCancelled).not.toHaveBeenCalled();
  expect(mockUnclaimed).not.toHaveBeenCalled();
  await act(async () => pending.resolve([{ ...exam, name: '刷新后的考试' }]));
  await settle();
  expect(button('加载刷新后的考试')).toBeDefined();
  expect(button('加载更多').disabled).toBe(false);
});
