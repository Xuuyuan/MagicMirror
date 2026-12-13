/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import * as Clipboard from 'expo-clipboard';
import { ProviderError } from '../domain/models';
import Result from '../../app/result';
import { ExamMeta } from '../../app/(tabs)/index';
import Subject from '../../app/subject';
import { QuestionImagePreview } from '../question-image-preview';
import { ProgressiveRows } from '../progressive-rows';
import type { AnswerSheet, ExamResult, SubjectDetail, SubjectStatistic } from '../domain/models';
import { distributionSection, essaySection } from '../providers/septnet-report';
import {
  zhixueDiagnosisSection,
  zhixueKnowledgeSection,
  zhixueTrendSections,
} from '../providers/zhixue-report';
import { useAppStore } from '../state/app';
import { balanceSection } from '../providers/zhixue-v25';
import { providerRegistry } from '../providers/registry';
import { ScoreDisplaySettings } from '../score-display-settings';
import type { GradeDisplayMode } from '../services/score-display';
import {
  archivedSheetColdMessage as mockArchivedSheetColdMessage,
  archivedSheetMessage as mockArchivedSheetMessage,
} from '../services/sheet-messages';
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
// These tests exercise score rendering, not the native academic-year control.
jest.mock('../academic-year-picker', () => ({ AcademicYearPicker: () => null }));

type Root = { render: (element: ReactNode) => void; unmount: () => void };
const { createRoot } = jest.requireActual<{ createRoot: (element: Element) => Root }>(
  'react-dom/client',
);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mockPush = jest.fn();
let mockProviderId = 'septnet';
let mockRouteExamName: string | undefined;
const mockSubject: SubjectDetail = {
  subjectId: 'fictional-subject',
  subject: '化学',
  score: 65,
  maxScore: 100,
  grade: 'B4',
  providerContext: { originalScore: '20', scaledScore: '65', gradePercentile: '36-43%' },
};
const mockResult: ExamResult = {
  examId: 'fictional-exam',
  displayExamId: 'original-exam',
  examName: '虚构考试',
  totalScore: 65,
  originalTotalScore: 20,
  maxTotalScore: 200,
  subjects: [
    { subject: '生物', status: 'absent' },
    mockSubject,
    { subject: '历史', status: 'absent' },
    { subject: '数学', score: 0 },
  ],
};
jest.mock('expo-router', () => ({
  useFocusEffect: jest.requireActual('react').useEffect,
  router: { push: (...args: unknown[]) => mockPush(...args) },
  useLocalSearchParams: () => ({
    accountId: 'fictional',
    examId: 'fictional-exam',
    subjectId: '化学',
    subject: '化学',
    examName: mockRouteExamName,
    examSubtitle: mockProviderId === 'ruiya' ? '高三物理组 报告' : undefined,
  }),
}));
jest.mock('../accounts-context', () => ({
  useAccounts: () => ({
    accounts: [{ id: 'fictional', revision: 'r1', providerId: mockProviderId }],
  }),
}));
jest.mock('../services/accounts', () => ({ withAccount: jest.fn() }));
jest.mock('../services/exam-binding', () => ({ supportsExamBinding: () => false }));
jest.mock('../providers/registry', () => ({ providerRegistry: { get: jest.fn() } }));
jest.mock('../state/app', () => {
  const { create } = jest.requireActual<typeof import('zustand')>('zustand');
  return {
    useAppStore: create<{
      showAbsentSubjects: boolean;
      showSubjectRateComparison: boolean;
      showExamStudentName: boolean;
      septnetGradeDisplay: GradeDisplayMode;
      dismissedNotices: string[];
      setShowAbsentSubjects: (show: boolean) => void;
      setShowSubjectRateComparison: (show: boolean) => void;
      setShowExamStudentName: (show: boolean) => void;
      setSeptnetGradeDisplay: (mode: GradeDisplayMode) => void;
      dismissNotice: (id: string) => void;
    }>((set) => ({
      showAbsentSubjects: true,
      showSubjectRateComparison: true,
      showExamStudentName: true,
      septnetGradeDisplay: 'both',
      dismissedNotices: [],
      setShowAbsentSubjects: (showAbsentSubjects) => set({ showAbsentSubjects }),
      setShowSubjectRateComparison: (showSubjectRateComparison) =>
        set({ showSubjectRateComparison }),
      setShowExamStudentName: (showExamStudentName) => set({ showExamStudentName }),
      setSeptnetGradeDisplay: (septnetGradeDisplay) => set({ septnetGradeDisplay }),
      dismissNotice: (id) =>
        set((state) => ({ dismissedNotices: [...state.dismissedNotices, id] })),
    })),
  };
});
let mockEssay: {
  prompt?: string;
  answerSheets: { subject: string; url: string; watermarked: boolean }[];
} = { answerSheets: [] };
let mockStatistics: SubjectStatistic[] = [];
const mockMarkedOptions = jest.fn();
let mockSheets: { data?: AnswerSheet[]; isPending?: boolean; error?: unknown } = { data: [] };
let mockAnswerSheets: AnswerSheet[] = [];
const mockRefetch = jest.fn();
let mockScoreError: ProviderError | undefined;
jest.mock('../services/queries', () => ({
  examResultQueryOptions: () => ({ data: mockResult, error: mockScoreError, refetch: mockRefetch }),
  subjectQueryOptions: () => ({ data: mockSubject, error: mockScoreError, refetch: mockRefetch }),
  watermarkedAnswerSheetsQueryOptions: () => {
    mockMarkedOptions();
    return { ...mockSheets, refetch: mockRefetch };
  },
  answerSheetsQueryOptions: () => ({
    queryKey: ['answer-sheets'],
    data: mockAnswerSheets,
    refetch: mockRefetch,
  }),
  paperImagesQueryOptions: () => ({ queryKey: ['paper-images'], data: [], refetch: mockRefetch }),
  essayQueryOptions: () => ({ data: mockEssay }),
  subjectStatisticsQueryOptions: () => ({ data: mockStatistics }),
}));
jest.mock('@tanstack/react-query', () => ({
  useQuery: (options: { isPending?: boolean }) => ({
    ...options,
    isPending: options.isPending ?? false,
  }),
  useQueryClient: () => ({}),
}));
jest.mock('react-native', () => ({
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  FlatList: ({
    data,
    initialNumToRender,
    ListHeaderComponent,
    renderItem,
  }: {
    data: AnswerSheet[];
    initialNumToRender: number;
    ListHeaderComponent: ReactNode;
    renderItem: (props: { item: AnswerSheet; index: number }) => ReactNode;
  }) => (
    <div>
      {ListHeaderComponent}
      {data.slice(0, initialNumToRender).map((item, index) => (
        <div key={item.url}>{renderItem({ item, index })}</div>
      ))}
    </div>
  ),
  Modal: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  StyleSheet: { absoluteFill: {} },
  View: ({
    children,
    style,
    accessibilityLabel,
    accessibilityRole,
  }: {
    children: ReactNode;
    style?: unknown;
    accessibilityLabel?: string;
    accessibilityRole?: string;
  }) => (
    <div
      data-style={JSON.stringify(style)}
      aria-label={accessibilityLabel}
      role={accessibilityRole}
    >
      {children}
    </div>
  ),
  Pressable: ({
    children,
    onPress,
    onLongPress,
    disabled,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress?: () => void;
    onLongPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button
      onClick={onPress}
      onContextMenu={onLongPress}
      disabled={disabled}
      aria-label={accessibilityLabel}
    >
      {children}
    </button>
  ),
}));
jest.mock('react-native-paper', () => {
  const List = { Icon: () => <span data-testid="arrow">→</span> };
  function MenuItem({ title, onPress }: { title: string; onPress: () => void }) {
    return (
      <button role="menuitem" onClick={onPress}>
        {title}
      </button>
    );
  }
  return {
    List,
    Portal: 'div',
    Dialog: Object.assign(
      ({ children }: { children: ReactNode }) => <div role="dialog">{children}</div>,
      {
        Title: 'div',
        Content: 'div',
        Actions: 'div',
      },
    ),
    useTheme: () => ({ colors: {} }),
    Text: ({
      children,
      variant,
      numberOfLines,
      adjustsFontSizeToFit,
      style,
    }: {
      children: ReactNode;
      variant?: string;
      numberOfLines?: number;
      adjustsFontSizeToFit?: boolean;
      style?: unknown;
    }) => (
      <span
        data-variant={variant}
        data-lines={numberOfLines}
        data-fit={adjustsFontSizeToFit}
        data-style={JSON.stringify(style)}
      >
        {children}
      </span>
    ),
    Button: ({
      disabled,
      children,
      onPress,
      accessibilityLabel,
    }: {
      disabled?: boolean;
      children: ReactNode;
      onPress?: () => void;
      accessibilityLabel?: string;
    }) => (
      <button disabled={disabled} aria-label={accessibilityLabel} onClick={onPress}>
        {children}
      </button>
    ),
    Checkbox: {
      Item: ({
        label,
        status,
        onPress,
      }: {
        label: string;
        status: 'checked' | 'unchecked';
        onPress: () => void;
      }) => (
        <button role="checkbox" aria-checked={status === 'checked'} onClick={onPress}>
          {label}
        </button>
      ),
    },
    Menu: { Item: MenuItem },
    IconButton: ({
      icon,
      onPress,
      accessibilityLabel,
    }: {
      icon: string;
      onPress?: () => void;
      accessibilityLabel?: string;
    }) => <button data-icon={icon} aria-label={accessibilityLabel} onClick={onPress} />,
  };
});
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  return function MockMaterialCommunityIcon({ name }: { name: string }) {
    return <span data-icon={name} />;
  };
});
jest.mock('../bento', () => ({
  BentoCard: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  BottomSheet: () => null,
  CollapsibleCard: ({ title, children }: { title: string; children?: ReactNode }) => (
    <div>
      <span>{title}</span>
      {children}
    </div>
  ),
  EmptyState: ({ title, description }: { title: string; description?: string }) => (
    <div>
      {title}
      {description}
    </div>
  ),
  FilterChips: ({
    options,
    value,
    onChange,
  }: {
    options: readonly { value: string; label: string }[];
    value: string;
    onChange: (value: string) => void;
  }) => (
    <div>
      {options.map((option) => (
        <button
          key={option.value}
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
  ScoreRing: ({ progress }: { progress: number }) => (
    <div data-testid="score-ring" data-progress={progress} />
  ),
  SegmentedControl: ({
    options,
    value,
    onChange,
  }: {
    options: readonly { value: string; label: string }[];
    value: string;
    onChange: (value: string) => void;
  }) => (
    <div role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          role="tab"
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
  SkeletonBlock: () => null,
  StatusBanner: ({ text, onDismiss }: { text: string; onDismiss?: () => void }) => (
    <div>
      <span>{text}</span>
      {onDismiss ? <button aria-label="关闭提示" onClick={onDismiss} /> : null}
    </div>
  ),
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
}));
jest.mock('../ui', () => ({
  Screen: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Body: ({ children }: { children: ReactNode }) => <div data-testid="body">{children}</div>,
  Card: ({ children }: { children: ReactNode }) => <div data-card="true">{children}</div>,
  Badge: ({ label }: { label: string }) => <span data-testid="badge">{label}</span>,
  showToast: jest.fn(),
  Header: ({
    title,
    subtitle,
    onTitleLongPress,
  }: {
    title: string;
    subtitle?: string;
    onTitleLongPress?: () => void;
  }) => (
    <>
      <h1 onContextMenu={onTitleLongPress}>{title}</h1>
      {subtitle ? <span data-testid="header-subtitle">{subtitle}</span> : null}
    </>
  ),
  ErrorCard: () => null,
  LoadingState: ({ label }: { label: string }) => <span>{label}</span>,
  useDoubleTap: (callback: unknown) => callback,
}));
jest.mock('../sheet-image', () => ({
  AdaptiveSheetImage: ({
    sheet,
    onError,
  }: {
    sheet: AnswerSheet;
    onError?: (message: string) => void;
  }) =>
    onError ? (
      <img
        alt=""
        data-testid="answer-thumbnail"
        onError={() => onError(mockArchivedSheetMessage)}
      />
    ) : sheet.watermarked ? (
      <img alt="" data-testid="marked-thumbnail" />
    ) : null,
  SheetViewerModal: ({
    sheets,
    initialIndex,
    onImageError,
  }: {
    sheets?: AnswerSheet[];
    initialIndex?: number;
    onImageError?: (message: string) => void;
  }) =>
    sheets?.length && onImageError ? (
      <button onClick={() => onImageError(mockArchivedSheetMessage)}>预览图归档</button>
    ) : sheets?.length ? (
      <span data-testid="preview">
        {initialIndex! + 1} / {sheets.length}
      </span>
    ) : null,
}));
const mockArchiveNotice = jest.fn();
jest.mock('../sheet-archive', () => ({
  SheetArchiveNotice: (props: unknown) => {
    mockArchiveNotice(props);
    return <span>{mockArchivedSheetColdMessage}</span>;
  },
}));
jest.mock('../sheet-actions', () => ({
  SheetActionsSheet: ({ sheet }: { sheet?: AnswerSheet }) =>
    sheet ? <span data-testid="actions">{sheet.url}</span> : null,
}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: ({
    children,
    accessibilityLabel,
  }: {
    children: ReactNode;
    accessibilityLabel?: string;
  }) => <svg aria-label={accessibilityLabel}>{children}</svg>,
  G: ({ children }: { children: ReactNode }) => <g>{children}</g>,
  Circle: ({ accessibilityLabel }: { accessibilityLabel?: string }) => (
    <circle aria-label={accessibilityLabel} />
  ),
  Line: () => <line />,
  Polygon: ({ points }: { points: string }) => <polygon points={points} />,
  Text: ({ children }: { children: ReactNode }) => <text>{children}</text>,
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  mockScoreError = undefined;
  jest.clearAllMocks();
  mockProviderId = 'septnet';
  mockRouteExamName = undefined;
  useAppStore.setState({
    showAbsentSubjects: true,
    showSubjectRateComparison: true,
    showExamStudentName: true,
    septnetGradeDisplay: 'both',
    dismissedNotices: [],
  });
  mockEssay = { answerSheets: [] };
  mockAnswerSheets = [];
  mockStatistics = [];
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it.each([
  [Result, '考试ID', 'original-exam'],
  [Subject, '科目ID', 'fictional-subject'],
] as const)('长按详情标题复制 ID %p', async (Page, label, id) => {
  await act(async () => root.render(<Page />));
  await act(async () => {
    container.querySelector('h1')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  });
  const dialog = container.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain(label + id);
  await act(async () => dialog.querySelector('button')!.click());
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(id);
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});

it('科目名回退时提示平台名称且只能关闭', async () => {
  const original = mockSubject.subjectId;
  const get = providerRegistry.get as unknown as jest.Mock;
  get.mockReturnValue({ metadata: { name: '虚构平台' } });
  try {
    mockSubject.subjectId = mockSubject.subject;
    await act(async () => root.render(<Subject />));
    await act(async () => {
      container
        .querySelector('h1')!
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    });
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('当前Provider【虚构平台】不支持获取科目ID。');
    const buttons = dialog.querySelectorAll('button');
    expect(buttons[0].disabled).toBe(true);
    await act(async () => buttons[1].click());
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  } finally {
    mockSubject.subjectId = original;
    get.mockReset();
  }
});

it.each([Result, Subject])('网络刷新失败保留成绩，权限撤销后隐藏缓存 %p', async (Page) => {
  mockScoreError = new ProviderError('NETWORK', 'offline');
  await act(async () => root.render(<Page />));
  expect(container.textContent).toContain('当前显示上次成绩');
  expect(container.textContent).toContain('65');
  mockScoreError = new ProviderError('RESTRICTED', 'restricted');
  await act(async () => root.render(<Page />));
  expect(container.textContent).not.toContain('65');
  expect(container.textContent).not.toContain('当前显示上次成绩');
});

it('renders and expands Zhixue trend, diagnosis and empty-table knowledge summaries in the existing pages', async () => {
  const resultSections = mockResult.reportSections;
  const subjectSections = mockSubject.reportSections;
  mockProviderId = 'zhixue';
  const rule = {
    ruleObtainType: 2,
    leveType: 'NUMBER',
    levelList: [
      { name: 'A等', lowBound: 0, upperBound: 15 },
      { name: 'B等', lowBound: 15, upperBound: 30 },
    ],
  };
  const trendSections = zhixueTrendSections(
    {
      scoreLevelType: 'number',
      list: [
        {
          tag: { code: 'clazz' },
          title: '虚构趋势建议',
          dataList: [
            {
              id: 'fictional-exam',
              name: '虚构历史考试',
              dateDisp: '01.02',
              level: 'B等',
              statTotalNum: 15,
              totalNum: 16,
            },
          ],
        },
        {
          tag: { code: 'grade' },
          title: '虚构年级趋势建议',
          dataList: [
            {
              id: 'fictional-exam',
              name: '虚构历史考试',
              dateDisp: '01.02',
              level: 'A等',
              statTotalNum: 100,
            },
          ],
        },
      ],
    },
    { clazz: rule, grade: rule },
    'fictional-exam',
  );
  mockResult.reportSections = [
    ...trendSections,
    zhixueDiagnosisSection({
      tips: '虚构学科诊断建议',
      list: [
        {
          subjectName: '虚构诊断学科',
          myRank: 20,
          rationalRank: 40,
          avgRank: 50,
          showGradeSecondary: false,
          tag: { name: '虚构学科评价' },
        },
        {
          subjectName: '虚构诊断乙',
          myRank: 30,
          rationalRank: 45,
          avgRank: 50,
          showGradeSecondary: false,
        },
        {
          subjectName: '虚构诊断丙',
          myRank: 40,
          rationalRank: 55,
          avgRank: 50,
          showGradeSecondary: false,
        },
      ],
    }),
  ];
  mockSubject.reportSections = [
    ...trendSections,
    zhixueKnowledgeSection({ tip: '虚构知识掌握建议', dataList: [] }),
  ];
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('班级人数15');
    expect(container.textContent).toContain('学校人数100');
    expect(container.textContent).not.toContain('班级人数15人');
    expect(container.textContent).not.toContain('学校人数100人');
    expect(container.textContent).not.toContain('年级人数');
    expect(container.textContent).toContain('班级排名（预估）3~4');
    expect(container.textContent).toContain('学校排名（预估）1~15');
    for (const label of ['班级排名（预估）', '学校排名（预估）']) {
      const caption = [...container.querySelectorAll('span')].find(
        (node) => node.textContent === label,
      )!;
      expect(caption.getAttribute('data-lines')).toBe('1');
      expect(caption.getAttribute('data-fit')).toBe('true');
    }
    expect(container.textContent).not.toContain('【班级】虚构趋势建议');
    expect(container.textContent).not.toContain('【学校】虚构学校趋势建议');
    expect(container.textContent).not.toContain('虚构学科诊断建议');
    expect(container.textContent).not.toContain('虚构历史考试');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开近五次成绩变化"]')!.click(),
    );
    expect(container.textContent).toContain('【班级】虚构趋势建议');
    expect(container.textContent).toContain('【学校】虚构学校趋势建议');
    expect(container.textContent).toContain('虚构历史考试');
    expect(container.textContent!.match(/虚构历史考试/g)).toHaveLength(1);
    const classRow = container.querySelector('[aria-label="01.02 · 虚构历史考试 班级"]')!;
    const gradeRow = container.querySelector('[aria-label="01.02 · 虚构历史考试 学校"]')!;
    expect(classRow.textContent).toBe('班级等第B等变化—人数15');
    expect(gradeRow.textContent).toBe('学校等第A等变化—人数100');
    for (const row of [classRow, gradeRow]) {
      expect(JSON.parse(row.getAttribute('data-style')!).flexDirection).toBe('row');
      expect(
        [...row.children].slice(1).map((cell) => JSON.parse(cell.getAttribute('data-style')!).flex),
      ).toEqual([1, 1, 1]);
    }
    expect(container.textContent).toContain('人数15');
    expect(container.textContent).not.toContain('总人数16');
    expect(container.querySelector('[aria-label="学科水平雷达图，刻度0至100"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="虚构诊断学科 本次水平80 / 100"]')).not.toBeNull();
    const polygons = container.querySelectorAll('polygon');
    expect(polygons).toHaveLength(9);
    for (const polygon of polygons) {
      expect(polygon.getAttribute('points')!.split(' ')).toHaveLength(3);
      expect(polygon.getAttribute('points')).not.toMatch(/NaN|undefined/);
    }
    const radar = container.querySelector('svg')!;
    expect([...radar.querySelectorAll('text')].map((node) => node.textContent)).toEqual([
      '虚构诊断学科',
      '虚构诊断乙',
      '虚构诊断丙',
    ]);
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开发挥水平学科诊断"]')!.click(),
    );
    expect(container.textContent).toContain('虚构学科诊断建议');
    expect(container.textContent).not.toContain('虚构学科评价');
    const advice = [...container.querySelectorAll('span')].find(
      (node) => node.textContent === '虚构学科诊断建议',
    )!;
    expect(radar.compareDocumentPosition(advice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起发挥水平学科诊断"]')!.click(),
    );
    expect(container.textContent).not.toContain('虚构学科诊断建议');
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.textContent).not.toContain('击败率80');
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('虚构知识掌握建议');
    expect(container.textContent).not.toContain('平台暂未提供知识点明细。');
  } finally {
    mockResult.reportSections = resultSections;
    mockSubject.reportSections = subjectSections;
  }
});

it('renders signed balance values with a zero reference instead of a 0-100 percentile label', async () => {
  const previous = mockResult.reportSections;
  mockResult.reportSections = [
    balanceSection({
      list: [
        { subjectName: '虚构物理', thisLevel: -3.2, usualLevel: -3.2, mediumLevel: 0 },
        { subjectName: '虚构英语', thisLevel: -4.9, usualLevel: -4.9, mediumLevel: 0 },
      ],
    }),
  ];
  try {
    await act(async () => root.render(<Result />));
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe(
      '学科水平雷达图，刻度-5至5',
    );
    expect(container.textContent).not.toContain('水平范围');
    expect(container.querySelector('[aria-label="虚构物理 本次水平-3.2"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="虚构英语 本次水平-4.9"]')).not.toBeNull();
    expect(container.textContent).not.toContain('平时水平');
  } finally {
    mockResult.reportSections = previous;
  }
});
it('uses the selected list name for a fallback title across rerenders and lets the only subject occupy the full row', async () => {
  const previous = { ...mockResult };
  mockProviderId = 'zhixue';
  mockRouteExamName = '虚构单科考试名称';
  Object.assign(mockResult, {
    examName: '考试报告',
    examNameIsFallback: true,
    totalScore: 0,
    maxTotalScore: 100,
    originalTotalScore: undefined,
    subjects: [{ id: 'chem', subject: '化学', score: 0, maxScore: 100 }],
  });
  try {
    await act(async () => root.render(<Result />));
    expect(container.querySelector('h1')?.textContent).toBe(mockRouteExamName);
    expect(container.textContent).toContain('总分0 / 100');
    const subject = container.querySelector<HTMLButtonElement>('[aria-label="查看化学详情"]')!;
    expect(JSON.parse(subject.closest('[data-style]')!.getAttribute('data-style')!)).toEqual({
      width: '100%',
    });
    await act(async () => subject.click());
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/subject',
      params: {
        accountId: 'fictional',
        examId: 'fictional-exam',
        examName: mockRouteExamName,
        subjectId: 'chem',
        subject: '化学',
      },
    });
    await act(async () => root.render(<Subject />));
    expect(container.querySelector('[data-testid="header-subtitle"]')?.textContent).toBe(
      mockRouteExamName,
    );
    expect(container.textContent).not.toContain('考试报告');
    await act(async () => root.render(<Result />));
    expect(container.querySelector('h1')?.textContent).toBe(mockRouteExamName);
  } finally {
    Object.assign(mockResult, previous);
    delete mockResult.examNameIsFallback;
  }
});

it('hides score-based estimates and keeps partially confirmed scopes in separate rows', async () => {
  const previous = mockResult.reportSections;
  const trend = {
    list: ['clazz', 'grade'].map((code) => ({
      tag: { code },
      dataList: [{ id: 'fictional-exam', level: 'B等', statTotalNum: 701 }],
    })),
  };
  const rule = {
    ruleObtainType: 2,
    leveType: 'NUMBER',
    levelList: [{ name: 'B等', lowBound: 15, upperBound: 30 }],
  };
  try {
    mockResult.reportSections = zhixueTrendSections(
      { ...trend, scoreLevelType: 'score' },
      { clazz: rule, grade: rule },
      'fictional-exam',
    );
    await act(async () => root.render(<Result />));
    expect(container.textContent).not.toContain('排名（预估）');
    expect(container.textContent).toContain('学校等第B等');
    mockResult.reportSections = zhixueTrendSections(
      { ...trend, scoreLevelType: 'number' },
      { grade: rule },
      'fictional-exam',
    );
    await act(async () => root.render(<Result />));
    expect(container.textContent).not.toContain('班级排名（预估）');
    expect(container.textContent).toContain('学校排名（预估）106~210');
    const labels = [...container.querySelectorAll('span')];
    const classMetric = labels.find((node) => node.textContent === '班级等第')!.parentElement!;
    const schoolMetric = labels.find((node) => node.textContent === '学校等第')!.parentElement!;
    expect(classMetric.parentElement).not.toBe(schoolMetric.parentElement);
    expect(JSON.parse(classMetric.getAttribute('data-style')!)[1].width).toBe('48%');
    expect(JSON.parse(schoolMetric.getAttribute('data-style')!)[1].width).toBe('31%');
  } finally {
    mockResult.reportSections = previous;
  }
});

it('renders a union scope in the same trend card and exam detail without a separate duplicate exam', async () => {
  const previous = mockResult.reportSections;
  const point = { id: 'fictional-exam', name: '虚构三范围考试', dateDisp: '07.01', level: 'B等' };
  const rule = {
    ruleObtainType: 2,
    leveType: 'NUMBER',
    levelList: [{ name: 'B等', lowBound: 5, upperBound: 10 }],
  };
  try {
    mockResult.reportSections = zhixueTrendSections(
      {
        scoreLevelType: 'number',
        list: [
          { tag: { code: 'clazz' }, dataList: [{ ...point, statTotalNum: 20 }] },
          { tag: { code: 'grade' }, dataList: [{ ...point, statTotalNum: 300 }] },
          {
            tag: { code: 'union' },
            title: '虚构联考总结',
            totalNum: 4000,
            dataList: [{ ...point, totalNum: 4000 }],
          },
        ],
      },
      { clazz: rule, grade: rule, union: rule },
      'fictional-exam',
    );
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('联考等第B等');
    expect(container.textContent).toContain('联考人数4000');
    expect(container.textContent).not.toContain('联考人数4000人');
    expect(container.textContent).toContain('联考排名（预估）201~400');
    expect(container.textContent).not.toContain('【联考】虚构联考总结');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开近五次成绩变化"]')!.click(),
    );
    expect(container.textContent!.match(/虚构三范围考试/g)).toHaveLength(1);
    expect(container.querySelector('[aria-label="07.01 · 虚构三范围考试 联考"]')?.textContent).toBe(
      '联考等第B等变化—人数4000',
    );
    expect(container.textContent).toContain('【联考】虚构联考总结');
    const summary = [...container.querySelectorAll('span')].find(
      (node) => node.textContent === '【联考】虚构联考总结',
    )!;
    const examTitle = [...container.querySelectorAll('span')].find(
      (node) => node.textContent === '07.01 · 虚构三范围考试',
    )!;
    const metric = [...container.querySelectorAll('span')].find(
      (node) => node.textContent === '联考人数',
    )!;
    expect(metric.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      summary.compareDocumentPosition(examTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  } finally {
    mockResult.reportSections = previous;
  }
});
it('keeps a true report exam name ahead of the list name and preserves multi-subject card widths', async () => {
  mockRouteExamName = '虚构旧列表名称';
  await act(async () => root.render(<Result />));
  expect(container.querySelector('h1')?.textContent).toBe('虚构考试');
  const subject = container.querySelector<HTMLButtonElement>('[aria-label="查看化学详情"]')!;
  expect(JSON.parse(subject.closest('[data-style]')!.getAttribute('data-style')!)).toEqual({
    width: '48%',
  });
  await act(async () => root.render(<Subject />));
  expect(container.querySelector('[data-testid="header-subtitle"]')?.textContent).toBe('虚构考试');
});
it('uses the safe generic title when neither a true report name nor selected list name is available', async () => {
  const previous = mockResult.examName;
  mockResult.examName = '考试报告';
  mockResult.examNameIsFallback = true;
  try {
    await act(async () => root.render(<Result />));
    expect(container.querySelector('h1')?.textContent).toBe('考试报告');
  } finally {
    mockResult.examName = previous;
    delete mockResult.examNameIsFallback;
  }
});

it.each<[GradeDisplayMode, string | undefined]>([
  ['both', 'B4 36-43%'],
  ['grade', 'B4'],
  ['percentile', '36-43%'],
  ['none', undefined],
])('设置切换 %s 即时更新总分、科目卡片与单科等第', async (mode, label) => {
  Object.assign(mockResult, { grade: 'B4', gradePercentile: '36-43%' });
  try {
    await act(async () =>
      root.render(
        <>
          <ScoreDisplaySettings />
          <Result />
          <Subject />
        </>,
      ),
    );
    const labels = {
      both: '等第及百分比均显示',
      grade: '只显示等第',
      percentile: '只显示百分比',
      none: '不显示',
    };
    expect(container.querySelector('[role="menu"]')).toBeNull();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="七天学堂-等第显示方式"]')!.click(),
    );
    expect(container.querySelectorAll('[role="menuitem"]')).toHaveLength(4);
    const option = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((button) => button.textContent === labels[mode])!;
    await act(async () => option.click());
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(container.querySelector('[aria-label="七天学堂-等第显示方式"]')?.textContent).toBe(
      labels[mode],
    );
    const grades = Array.from(container.querySelectorAll('[data-testid="badge"]')).filter(
      (badge) => badge.textContent !== '缺考',
    );
    expect(grades.map((badge) => badge.textContent)).toEqual(label ? [label, label, label] : []);
  } finally {
    delete mockResult.grade;
    delete mockResult.gradePercentile;
  }
});

it('成绩显示设置默认显示学生名字，可以切换为隐藏', async () => {
  await act(async () => root.render(<ScoreDisplaySettings />));
  expect(container.textContent).toContain('仅影响部分平台中明确标记有缺考的科目');
  const studentSetting = () =>
    container.querySelector<HTMLButtonElement>('[aria-label^="在考试界面显示学生名字："]')!;
  expect(studentSetting().textContent).toBe('显示');
  await act(async () => studentSetting().click());
  const hide = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(
    (item) => item.textContent === '隐藏',
  )!;
  await act(async () => hide.click());
  expect(studentSetting().textContent).toBe('隐藏');
  expect(useAppStore.getState().showExamStudentName).toBe(false);
});

it('可以隐藏和恢复各科得分率对比，科目卡片仍可查看', async () => {
  const originalSubjects = mockResult.subjects;
  mockResult.subjects = [...originalSubjects, { subject: '物理', score: 36, maxScore: 50 }];
  try {
    await act(async () =>
      root.render(
        <>
          <ScoreDisplaySettings />
          <Result />
        </>,
      ),
    );
    const comparison = () =>
      Array.from(container.querySelectorAll('span')).find(
        (element) => element.textContent === '各科得分率对比',
      )?.parentElement;
    const choose = async (label: string) => {
      await act(async () =>
        container.querySelector<HTMLButtonElement>('[aria-label^="显示各科得分率对比："]')!.click(),
      );
      const item = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((button) => button.textContent === label)!;
      await act(async () => item.click());
    };

    expect(comparison()?.textContent).toContain('物理72%');
    await choose('隐藏');
    expect(comparison()).toBeUndefined();
    expect(container.querySelector('[aria-label="查看物理详情"]')).not.toBeNull();
    await choose('显示');
    expect(comparison()?.textContent).toContain('化学65%');
  } finally {
    mockResult.subjects = originalSubjects;
  }
});

it('隐藏缺考仅过滤明确缺考，保留零分和无分数的正常科目，且切回显示可恢复', async () => {
  const originalSubjects = mockResult.subjects;
  mockResult.subjects = [...originalSubjects, { subject: '物理' }];
  try {
    await act(async () =>
      root.render(
        <>
          <ScoreDisplaySettings />
          <Result />
        </>,
      ),
    );
    const selectAbsent = async (text: string) => {
      await act(async () =>
        container.querySelector<HTMLButtonElement>('[aria-label^="显示缺考科目："]')!.click(),
      );
      const option = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ).find((button) => button.textContent === text)!;
      await act(async () => option.click());
      expect(container.querySelector('[role="menu"]')).toBeNull();
      expect(container.querySelector('[aria-label^="显示缺考科目："]')?.textContent).toBe(text);
    };
    await selectAbsent('隐藏');
    expect(container.querySelector('[aria-label="生物，缺考"]')).toBeNull();
    expect(container.querySelector('[aria-label="历史，缺考"]')).toBeNull();
    expect(container.querySelector('[aria-label="查看数学详情"]')?.textContent).toContain('0');
    expect(container.querySelector('[aria-label="查看物理详情"]')).not.toBeNull();
    expect(mockResult.subjects).toHaveLength(5);
    await selectAbsent('显示');
    expect(container.querySelector('[aria-label="生物，缺考"]')).not.toBeNull();
  } finally {
    mockResult.subjects = originalSubjects;
  }
});

it('七天只显示百分比时缺失百分比不回退等第，其他平台不受设置影响', async () => {
  const context = mockSubject.providerContext;
  try {
    mockSubject.providerContext = {};
    useAppStore.setState({ septnetGradeDisplay: 'percentile' });
    await act(async () => root.render(<Subject />));
    expect(container.querySelector('[data-testid="badge"]')).toBeNull();
    mockProviderId = 'ruiya';
    await act(async () => {
      useAppStore.setState({ septnetGradeDisplay: 'none' });
      root.render(<Subject />);
    });
    expect(container.querySelector('[data-testid="badge"]')?.textContent).toBe('B4');
  } finally {
    mockSubject.providerContext = context;
  }
});

it.each([true, false, undefined])('考试列表按已知属性显示联考或校考徽标 %s', async (isUnion) => {
  await act(async () =>
    root.render(
      <ExamMeta exam={{ id: 'fictional-exam', name: '虚构考试', isUnion }} loading={false} />,
    ),
  );
  expect(container.querySelector('[data-testid="badge"]')?.textContent).toBe(
    isUnion === undefined ? undefined : isUnion ? '联考' : '校考',
  );
});

it('七天科目页面按题型独立展开分布，显示百分比且不标记本人答案', async () => {
  mockSubject.reportSections = [
    essaySection({ score: '0', full: '60', avg: '35', max: '55', highCount: '20' })!,
    distributionSection([
      {
        th: '1',
        sort: 1,
        distri: [
          { key: 'A', value: '0.25' },
          { key: 'B', value: '99.75' },
        ],
      },
      {
        th: '2',
        sort: 2,
        distri: [
          { key: '零分', value: '0' },
          { key: '满分(4)', value: '100' },
        ],
      },
    ])!,
  ];
  try {
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain(
      '个人得分0分满分60分年级均分35分最高分55分更高分人数20人',
    );
    expect(container.textContent).not.toContain('考试小结');
    expect(container.textContent).not.toContain('<span>');
    expect(container.textContent).toContain('选项分布 · 1题');
    expect(container.textContent).toContain('得分区间分布 · 1题');
    expect(container.textContent).not.toContain('第 1 题');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开选项分布"]')!.click(),
    );
    expect(container.textContent).toContain('第 1 题A0.25%B99.75%');
    expect(container.textContent).not.toContain('第 2 题');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开得分区间分布"]')!.click(),
    );
    expect(container.textContent).toContain('第 2 题满分(4)100%');
    // 0% 的区间没有信息量：整行不渲染，只剩其余区间。
    expect(container.textContent).not.toContain('零分');
    expect(container.querySelector('[aria-label="第 2 题 零分 0%"]')).toBeNull();
    expect(
      container.querySelector('[aria-label="第 2 题 满分(4) 100%"] [data-style*="100%"]'),
    ).not.toBeNull();
    expect(container.textContent).not.toContain('正确答案：A');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起选项分布"]')!.click(),
    );
    expect(container.textContent).not.toContain('第 1 题');
    expect(container.textContent).toContain('第 2 题');
    expect(container.textContent).not.toContain('展示平台原始分布值');
  } finally {
    delete mockSubject.reportSections;
  }
});

it('分布先显示十题，显示全部后可恢复；收起再展开也恢复十题', async () => {
  mockSubject.reportSections = [
    distributionSection(
      Array.from({ length: 12 }, (_, index) => ({
        th: String(index + 1),
        distri: [
          { key: 'A', value: '25' },
          { key: 'B', value: '-' },
          { key: 'C', value: '75' },
          { key: 'D', value: '—' },
          { key: '漏填', value: '0' },
        ],
      })),
    )!,
  ];
  try {
    await act(async () => root.render(<Subject />));
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开选项分布"]')!.click(),
    );
    expect(container.textContent).toContain('第 10 题');
    expect(container.textContent).not.toContain('第 11 题');
    expect(container.textContent).toContain('A25%C75%漏填0%');
    expect(container.textContent).not.toContain('B—');
    expect(container.textContent).not.toContain('B-');
    expect(container.textContent).not.toContain('D—');
    const all = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent === '显示全部 12 题',
      )!;
    await act(async () => all().click());
    expect(container.textContent).toContain('第 12 题');
    await act(async () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent === '仅显示前 10 题')!
        .click(),
    );
    expect(container.textContent).not.toContain('第 11 题');
    await act(async () => all().click());
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起选项分布"]')!.click(),
    );
    expect(container.textContent).not.toContain('第 1 题');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开选项分布"]')!.click(),
    );
    expect(container.textContent).not.toContain('第 11 题');
  } finally {
    delete mockSubject.reportSections;
  }
});

it('长分布逐帧追加题目，恢复预览后不再追加', async () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const schedule = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => {
    frames.set(++id, fn);
    return id;
  });
  const cancel = jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((key) => {
    if (key != null) frames.delete(key);
  });
  mockSubject.reportSections = [
    distributionSection(
      Array.from({ length: 45 }, (_, index) => ({
        th: String(index + 1),
        distri: [
          { key: 'A', value: '25' },
          { key: 'B', value: '75' },
        ],
      })),
    )!,
  ];
  try {
    await act(async () => root.render(<Subject />));
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开选项分布"]')!.click(),
    );
    const click = async (label: string) =>
      act(async () =>
        Array.from(container.querySelectorAll('button'))
          .find((b) => b.textContent === label)!
          .click(),
      );
    await click('显示全部 45 题');
    expect(container.textContent).toContain('第 20 题');
    expect(container.textContent).not.toContain('第 21 题');
    await act(async () => {
      frames.get(id)!(0);
    });
    expect(container.textContent).toContain('第 30 题');
    await click('仅显示前 10 题');
    expect(frames.has(id)).toBe(false);
    expect(container.textContent).not.toContain('第 11 题');
  } finally {
    delete mockSubject.reportSections;
    schedule.mockRestore();
    cancel.mockRestore();
  }
});

it('得分区间分布隐藏 0% 区间，剔除全零题，并在展开收起时复用筛选结果', async () => {
  mockSubject.reportSections = [
    distributionSection([
      {
        th: '3',
        sort: 3,
        distri: [
          { key: '零分', value: '0' },
          { key: '1-2分', value: '0.25' },
          { key: '满分(4)', value: '99.75' },
        ],
      },
      {
        th: '4',
        sort: 4,
        distri: [
          { key: '零分', value: '0' },
          { key: '满分(4)', value: '0' },
        ],
      },
    ])!,
  ];
  const group = mockSubject.reportSections[0].distributions!.find(
    ({ layout }) => layout === 'bars',
  )!;
  const hiddenBin = group.questions[0].bins.find(({ percent }) => percent === 0)!;
  const checkHiddenBin = jest.fn(() => 0);
  Object.defineProperty(hiddenBin, 'percent', { get: checkHiddenBin });
  try {
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('得分区间分布 · 1题');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开得分区间分布"]')!.click(),
    );
    expect(container.textContent).toContain('第 3 题1-2分0.25%满分(4)99.75%');
    expect(container.textContent).not.toContain('零分');
    expect(container.textContent).not.toContain('第 4 题');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起得分区间分布"]')!.click(),
    );
    expect(checkHiddenBin).toHaveBeenCalledTimes(1);
  } finally {
    delete mockSubject.reportSections;
  }
});

it('睿芽保留分组副标题，科目卡片和详情均隐藏占位等第', async () => {
  const grade = mockSubject.grade;
  mockProviderId = 'ruiya';
  mockSubject.grade = ' - ';
  try {
    await act(async () =>
      root.render(
        <>
          <Result />
          <Subject />
        </>,
      ),
    );
    expect(container.querySelector('[data-testid="header-subtitle"]')?.textContent).toBe(
      '高三物理组 报告',
    );
    const badges = () =>
      Array.from(container.querySelectorAll('[data-testid="badge"]'), (node) => node.textContent);
    expect(badges().some((label) => label?.trim().startsWith('-'))).toBe(false);
    mockSubject.grade = 'A';
    await act(async () =>
      root.render(
        <>
          <Result />
          <Subject />
        </>,
      ),
    );
    expect(badges().filter((label) => label?.startsWith('A'))).toHaveLength(2);
  } finally {
    mockSubject.grade = grade;
  }
});

it('智学网未结算时隐藏空卡片，保留独立信息并在总分发布后恢复', async () => {
  const previous = { ...mockResult };
  mockProviderId = 'zhixue';
  delete mockResult.totalScore;
  delete mockResult.originalTotalScore;
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).not.toContain('总分');
    expect(container.querySelector('[data-card]:empty')).toBeNull();
    expect(container.textContent).toContain('化学');
    mockResult.participantCount = 120;
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('考生人数 120 人');
    expect(container.textContent).not.toContain('总分');
    delete mockResult.participantCount;
    mockResult.grade = 'B';
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('总分B');
    delete mockResult.grade;
    mockResult.originalTotalScore = 0;
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('原始 0');
    mockResult.totalScore = 0;
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('总分0 / 200');
  } finally {
    delete mockResult.grade;
    delete mockResult.participantCount;
    Object.assign(mockResult, previous);
  }
});

it.each([true, false])('总分头部展示等级、发布时间，人数旁展示联考属性 %s', async (isUnion) => {
  Object.assign(mockResult, {
    grade: 'B4',
    gradePercentile: '36-43%',
    publishedAt: '2026-05-27 10:00:00',
    participantCount: 512,
    isUnion,
  });
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('总分B4 36-43%');
    expect(container.textContent).toContain('发布时间 2026-05-27 10:00:00');
    expect(container.textContent).toContain(`考生人数 512 人${isUnion ? '联考' : '校考'}`);
    expect(container.textContent).not.toContain('考试信息');
    expect(container.textContent).not.toContain('考试小结');
  } finally {
    delete mockResult.grade;
    delete mockResult.gradePercentile;
    delete mockResult.publishedAt;
    delete mockResult.participantCount;
    delete mockResult.isUnion;
  }
});

it('dismisses the image loading modal through its backdrop without a visible close button', async () => {
  const dismiss = jest.fn();
  await act(async () =>
    root.render(
      <QuestionImagePreview
        selection={{ question: { id: 'q1', label: '虚构题目' }, kind: 'student' }}
        accountId="fictional"
        revision="r1"
        examId="fictional-exam"
        subjectId="fictional-subject"
        onDismiss={dismiss}
        onLongPress={jest.fn()}
      />,
    ),
  );
  const message = Array.from(container.querySelectorAll('span')).find(
    (x) => x.textContent === '正在获取作答图片…',
  );
  expect(message).toBeDefined();
  expect(container.textContent).not.toContain('关闭');
  await act(async () => message!.click());
  expect(dismiss).not.toHaveBeenCalled();
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="关闭图片预览"]')!.click(),
  );
  expect(dismiss).toHaveBeenCalledTimes(1);
});

it('opens and closes a question image on the subject page and retains whole-subject summaries after filtering', async () => {
  mockSubject.questions = [
    { id: 'right', label: '虚构全对题', score: 3, maxScore: 3, kind: 'objective' },
    {
      id: 'wrong',
      label: '虚构失分题',
      score: 1,
      maxScore: 3,
      kind: 'subjective',
      providerContext: { answerImageAvailable: 'true' },
    },
  ];
  mockSubject.questionScoreSummaries = [{ kind: 'objective', score: 3, maxScore: 3 }];
  try {
    await act(async () => root.render(<Subject />));
    const open = container.querySelector<HTMLButtonElement>('[aria-label="查看虚构失分题作答"]')!;
    await act(async () => open.click());
    expect(container.textContent).toContain('正在获取作答图片…');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="关闭图片预览"]')!.click(),
    );
    expect(container.textContent).not.toContain('正在获取作答图片…');
    await act(async () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent === '仅错题')!
        .click(),
    );
    expect(container.textContent).not.toContain('虚构全对题');
    expect(container.textContent).toContain('虚构失分题');
    expect(container.textContent).toContain('客观题（3/3）');
  } finally {
    delete mockSubject.questions;
    delete mockSubject.questionScoreSummaries;
  }
});

it('考试详情显示总分和单科赋分/原始分，缺考置底不可点击，正常科目仍可跳转', async () => {
  const originalOrder = mockResult.subjects.map((item) => item.subject);
  await act(async () => root.render(<Result />));
  expect(container.textContent).toContain('总分65 / 200原始 20');
  const cards = Array.from(container.querySelectorAll<HTMLButtonElement>('button'));
  expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
    '查看化学详情',
    '查看数学详情',
    '生物，缺考',
    '历史，缺考',
  ]);
  expect(cards[0].textContent).toContain('65 / 100原始 20');
  expect(cards[0].querySelector('[data-testid="badge"]')?.textContent).toBe('B4 36-43%');
  expect(cards[0].textContent).not.toContain('赋分');
  expect(cards[1].textContent).toContain('0');
  for (const card of cards.slice(2)) {
    expect(card.disabled).toBe(true);
    expect(card.querySelector('[data-testid="badge"]')?.textContent).toBe('缺考');
    expect(card.querySelector('[data-testid="arrow"]')).toBeNull();
    await act(async () => card.click());
  }
  expect(mockPush).not.toHaveBeenCalled();
  await act(async () => cards[0].click());
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/subject',
    params: {
      accountId: 'fictional',
      examId: 'fictional-exam',
      examName: '虚构考试',
      subjectId: '化学',
      subject: '化学',
    },
  });
  expect(mockResult.subjects.map((item) => item.subject)).toEqual(originalOrder);
});

it('科目卡片分数行禁止换行，赋分与原始分同排，宽度不足时由字号自适应', async () => {
  await act(async () => root.render(<Result />));
  const card = container.querySelector<HTMLElement>('[aria-label="查看化学详情"]')!;
  const row = Array.from(card.querySelectorAll<HTMLElement>('[data-style]')).find((node) =>
    node.getAttribute('data-style')!.includes('"alignItems":"baseline"'),
  )!;
  expect(JSON.parse(row.getAttribute('data-style')!)).toEqual({
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  });
  expect(row.textContent).toBe('65 / 100原始 20');
  const score = row.querySelector<HTMLElement>('[data-variant="headlineSmall"]')!;
  expect(score.getAttribute('data-lines')).toBe('1');
  expect(score.getAttribute('data-fit')).toBe('true');
  expect(JSON.parse(score.getAttribute('data-style')!)).toEqual({ flexShrink: 1 });
  expect(
    row.querySelector<HTMLElement>('[data-variant="bodySmall"]')!.getAttribute('data-lines'),
  ).toBe('1');
});

it('排名格子在名次后显示班级和学校击败率', async () => {
  mockResult.rankings = [
    { scope: 'class', rank: 5 },
    { scope: 'grade', rank: 40 },
  ];
  mockResult.ranking = { scope: 'grade', rank: 40 };
  mockResult.defeatRates = [
    { scope: 'class', value: 60.5 },
    { scope: 'grade', value: 55.2 },
  ];
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('班级5击败率 60.5%');
    expect(container.textContent).toContain('学校40击败率 55.2%');
  } finally {
    delete mockResult.rankings;
    delete mockResult.ranking;
    delete mockResult.defeatRates;
  }
});

it('单一班级排名只显示班级和对应的击败率', async () => {
  mockResult.ranking = { scope: 'class', rank: 5, total: 30 };
  mockResult.defeatRates = [
    { scope: 'class', value: 60.5 },
    { scope: 'grade', value: 90.1 },
  ];
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('班级5/ 30击败率 60.5%');
    expect(container.textContent).not.toContain('联考');
    expect(container.textContent).not.toContain('90.1%');
  } finally {
    delete mockResult.ranking;
    delete mockResult.defeatRates;
  }
});

it('考试和科目详情只在主分数后显示满分，原始分不重复显示满分', async () => {
  const previous = mockSubject.providerContext;
  mockSubject.providerContext = { ...previous, originalMaxScore: '50' };
  mockResult.originalMaxTotalScore = 150;
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('总分65 / 200原始 20');
    expect(container.textContent).not.toContain('原始 20 /');
    expect(container.querySelector('[aria-label="查看化学详情"]')?.textContent).toContain(
      '65 / 100原始 20',
    );
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('65 / 100B4 36-43%原始 20');
    expect(container.textContent).not.toContain('原始 20 /');
  } finally {
    mockSubject.providerContext = previous;
    delete mockResult.originalMaxTotalScore;
  }
});

it('科目详情同时显示赋分和原始分', async () => {
  await act(async () => root.render(<Subject />));
  expect(container.textContent).toContain('65 / 100B4 36-43%原始 20');
  expect(container.querySelector('[data-testid="badge"]')?.textContent).toBe('B4 36-43%');
  expect(container.textContent).not.toContain('等第 B4');
  expect(container.textContent).not.toContain('赋分');
});

it('分帧追加只构造新增行，替换同长度数据时更新已挂载批次', async () => {
  jest.useFakeTimers();
  const items = Array.from({ length: 23 }, (_, index) => index + 1);
  const renderItem = jest.fn((item: number, index: number) => <span key={index}>{item},</span>);
  try {
    await act(async () => root.render(<ProgressiveRows items={items} renderItem={renderItem} />));
    for (const count of [20, 23]) {
      await act(async () => {
        jest.advanceTimersByTime(16);
      });
      expect(renderItem).toHaveBeenCalledTimes(count);
      expect(renderItem).toHaveBeenLastCalledWith(count, count - 1);
    }
    const updated = items.map((value) => value * 2);
    await act(async () => root.render(<ProgressiveRows items={updated} renderItem={renderItem} />));
    expect(container.textContent).toBe(updated.join(',') + ',');
  } finally {
    jest.useRealTimers();
  }
});

it.each(['知识章节', '题组得分率', '逐题分析'])('%s 分帧展开并复用已有行', async (title) => {
  jest.useFakeTimers();
  const labels = Array.from({ length: 23 }, (_, index) => `虚构条目 ${index + 1}`);
  const read = jest.fn();
  if (title === '知识章节') {
    mockSubject.chapterAnalysis = labels.map((label) => ({ label, values: { 得分: '0' } }));
    Object.defineProperty(mockSubject.chapterAnalysis[0], 'values', {
      get: read.mockReturnValue({ 得分: '0' }),
    });
  } else if (title === '逐题分析') {
    const items = labels.map((label) => ({ label, values: { 得分: '0' } }));
    Object.defineProperty(items[0], 'values', { get: read.mockReturnValue({ 得分: '0' }) });
    mockSubject.reportSections = [{ id: 'analysis', title, items }];
  } else {
    const series = [{ label: '本人', percent: 0 }];
    const comparisons = labels.map((label) => ({ label, series }));
    Object.defineProperty(comparisons[0], 'series', { get: read.mockReturnValue(series) });
    mockSubject.reportSections = [{ id: 'rates', title, comparisons }];
  }
  const toggle = async (action: string) =>
    act(async () =>
      container.querySelector<HTMLButtonElement>(`[aria-label="${action}${title}"]`)!.click(),
    );
  const frame = async () =>
    act(async () => {
      jest.advanceTimersByTime(16);
    });
  try {
    await act(async () => root.render(<Subject />));
    await toggle('展开');
    expect(container.textContent).toContain(labels[9]);
    expect(container.textContent).not.toContain(labels[10]);
    expect(read).toHaveBeenCalledTimes(1);
    await frame();
    expect(container.textContent).toContain(labels[19]);
    expect(container.textContent).not.toContain(labels[20]);
    expect(read).toHaveBeenCalledTimes(1);
    await toggle('收起');
    await frame();
    expect(container.textContent).not.toContain(labels[0]);
    await toggle('展开');
    expect(container.textContent).not.toContain(labels[10]);
    await frame();
    await frame();
    expect(container.textContent).toContain(labels[22]);
  } finally {
    delete mockSubject.chapterAnalysis;
    delete mockSubject.reportSections;
    jest.useRealTimers();
  }
});

it('知识章节默认收起，展开显示得分等级与基准，缺少满分时保留文字', async () => {
  mockSubject.chapterAnalysis = [
    {
      label: '虚构章节',
      values: {},
      scoreBreakdown: {
        score: 0,
        maxScore: 6,
        grade: 'C',
        benchmarks: [
          { label: '特控线基准', score: 5 },
          { label: '本科线基准', score: 3 },
        ],
      },
    },
    {
      label: '缺失满分章节',
      values: { 个人得分: '2', 达标分A: '3' },
      scoreBreakdown: { score: 2, benchmarks: [] },
    },
  ];
  try {
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('知识章节');
    expect(container.textContent).not.toContain('· 2项');
    expect(container.textContent).not.toContain('虚构章节');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开知识章节"]')!.click(),
    );
    expect(container.textContent).toContain('虚构章节0 / 6C');
    expect(container.textContent).toContain('特控线基准5');
    expect(container.textContent).toContain('本科线基准3');
    expect(container.textContent).toContain('个人得分 2 · 达标分A 3');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起知识章节"]')!.click(),
    );
    expect(container.textContent).not.toContain('虚构章节');
  } finally {
    delete mockSubject.chapterAnalysis;
  }
});

it('答题详情默认展开，收起隐藏内容，再展开恢复内容', async () => {
  mockSubject.questionNotice = '虚构答题说明';
  try {
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('虚构答题说明');
    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="收起答题详情"]')!;
    expect(toggle.dataset.icon).toBe('chevron-up');
    await act(async () => toggle.click());
    expect(container.textContent).not.toContain('虚构答题说明');
    expect(container.textContent).toContain('答题详情');
    expect(toggle.getAttribute('aria-label')).toBe('展开答题详情');
    await act(async () => toggle.click());
    expect(container.textContent).toContain('虚构答题说明');
  } finally {
    delete mockSubject.questionNotice;
  }
});

it('科目各范围排名以大字号显示名次，小字号显示总人数', async () => {
  mockSubject.statistics = [
    { scope: '班级', rank: 2, participantCount: 30 },
    { scope: '年级', rank: 4, participantCount: 100 },
    { scope: '总排名', rank: 15, participantCount: 200 },
  ];
  mockSubject.defeatRates = [
    { scope: 'class', value: 70.1 },
    { scope: 'grade', value: 62.3 },
  ];
  try {
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('联考排名');
    expect(container.textContent).toContain('学校排名');
    expect(container.textContent).not.toContain('年级');
    expect(
      Array.from(container.querySelectorAll('[data-variant="bodySmall"]')).map(
        (node) => node.textContent,
      ),
    ).toEqual(expect.arrayContaining(['/ 30', '/ 100', '/ 200']));
    expect(
      Array.from(container.querySelectorAll('[data-variant="headlineSmall"]')).map(
        (node) => node.textContent,
      ),
    ).toEqual(['2', '4', '15']);
    expect(container.textContent).toContain('击败率 70.1%');
    expect(container.textContent).toContain('击败率 62.3%');
  } finally {
    delete mockSubject.statistics;
    delete mockSubject.defeatRates;
  }
});

it('总分分数线直接显示各线分数及单位，无需展开', async () => {
  mockResult.reportSections = [
    {
      id: 'score-lines',
      title: '总分分数线',
      highlights: [
        { label: '特控线', value: '500.5', unit: '分' },
        { label: '本科线', value: '400', unit: '分' },
      ],
    },
  ];
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('总分分数线特控线500.5分本科线400分');
    expect(
      Array.from(container.querySelectorAll('button')).some(
        (button) => button.textContent === '展开',
      ),
    ).toBe(false);
  } finally {
    delete mockResult.reportSections;
  }
});

it('章节建议随概览展开收起，仅有说明时也可以展开', async () => {
  mockSubject.reportSections = [
    { id: 'chapter-summary', title: '章节概览', notes: ['虚构学习建议'], collapseNotes: true },
  ];
  try {
    await act(async () => root.render(<Subject />));
    expect(container.textContent).not.toContain('虚构学习建议');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开章节概览"]')!.click(),
    );
    expect(container.textContent).toContain('虚构学习建议');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起章节概览"]')!.click(),
    );
    expect(container.textContent).not.toContain('虚构学习建议');
  } finally {
    delete mockSubject.reportSections;
  }
});

it('综合分析默认折叠，展开显示数值与对比，收起后保留说明', async () => {
  mockResult.reportSections = [
    {
      id: 'fictional-comparison',
      title: '学科表现',
      comparisonMetric: '超过比例',
      notes: ['虚构说明'],
      items: [{ label: '化学', values: { 超过比例: '50%' } }],
      comparisons: [{ label: '化学', series: [{ label: '本人', percent: 50 }] }],
    },
  ];
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('学科表现虚构说明');
    expect(container.textContent).not.toContain('50%');
    const toggle = container.querySelector<HTMLButtonElement>('[aria-label="展开学科表现"]')!;
    expect(toggle.dataset.icon).toBe('chevron-down');
    expect(toggle.textContent).toBe('');
    await act(async () => toggle.click());
    expect(container.textContent).toContain('超过比例50%');
    expect(container.textContent).toContain('化学 · 超过比例本人50%');
    expect(container.textContent).not.toContain('得分率');
    expect(toggle.getAttribute('aria-label')).toBe('收起学科表现');
    expect(toggle.dataset.icon).toBe('chevron-up');
    await act(async () => toggle.click());
    expect(container.textContent).not.toContain('50%');
    expect(container.textContent).toContain('虚构说明');
    expect(toggle.dataset.icon).toBe('chevron-down');
  } finally {
    delete mockResult.reportSections;
  }
});

it('作文卡片按数据出现，原卷入口与科目统计按能力显示', async () => {
  const get = providerRegistry.get as unknown as jest.Mock;
  await act(async () => root.render(<Subject />));
  expect(
    Array.from(container.querySelectorAll('[role="tab"]'), (tab) => tab.textContent),
  ).toContain('答题卡');
  expect(container.textContent).not.toContain('答题卡/原卷');
  expect(container.textContent).not.toContain('查看答题卡');
  expect(container.textContent).not.toContain('查看原卷');
  expect(container.textContent).not.toContain('作文');

  get.mockReturnValue({
    getEssayDetail: () => undefined,
    getDebugSubjectFields: () => undefined,
    getPaperImages: () => undefined,
  });
  mockEssay = {
    prompt: '虚构作文题干',
    answerSheets: [{ subject: '化学', url: 'https://example.com/essay.jpg', watermarked: true }],
  };
  mockStatistics = [
    { scope: '学校参考', participantCount: 584 },
    { scope: '学校', rank: 164, rankMax: 211, estimate: true },
  ];
  await act(async () => root.render(<Subject />));
  const sheetTab = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
    (button) => button.textContent === '答题卡/原卷',
  )!;
  expect(container.textContent).not.toContain('查看答题卡');
  expect(container.textContent).not.toContain('查看原卷');
  await act(async () => sheetTab.click());
  const paperTab = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
    (button) => button.textContent === '试卷原卷',
  )!;
  await act(async () => paperTab.click());
  expect(container.textContent).toContain('暂无试卷原卷');
  expect(container.textContent).toContain(
    '原卷为联考/学校管理员上传。\n若管理员未上传，无法在此查看。',
  );
  await act(async () =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find((button) => button.textContent === '概览分析')!
      .click(),
  );
  const essayToggle = container.querySelector<HTMLButtonElement>('[aria-label="收起作文"]')!;
  expect(essayToggle.dataset.icon).toBe('chevron-up');
  expect(container.textContent).toContain('虚构作文题干');
  expect(container.textContent).toContain('查看本人作答');
  await act(async () =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent === '查看本人作答')!
      .click(),
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="收起作文"]')!.click(),
  );
  expect(container.textContent).not.toContain('虚构作文题干');
});

it('概览和折叠状态不挂载水印卡查询，展开逐题明细后才加载', async () => {
  const get = providerRegistry.get as unknown as jest.Mock;
  get.mockReturnValue({ getWatermarkedAnswerSheets: jest.fn() });
  const pages = Array.from({ length: 24 }, (_, index) => ({
    subject: '化学',
    url: `https://example.com/marked-${index}.jpg`,
    watermarked: true,
  }));
  mockSheets = { data: pages };
  const previous = mockSubject.abilityAnalysis;
  mockSubject.abilityAnalysis = [{ label: '虚构能力', values: {} }];
  try {
    await act(async () => root.render(<Subject />));
    expect(mockMarkedOptions).not.toHaveBeenCalled();
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((b) => b.textContent === '逐题明细')!
        .click(),
    );
    expect(mockMarkedOptions).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="body"]')).toBeNull();
    const thumbnails = container.querySelectorAll('[data-testid="marked-thumbnail"]');
    expect(thumbnails).toHaveLength(3);
    const page = thumbnails[1].closest('button')!;
    await act(async () => {
      page.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="actions"]')?.textContent).toBe(pages[1].url);
    await act(async () => page.click());
    expect(container.querySelector('[data-testid="preview"]')?.textContent).toBe('2 / 24');
    mockMarkedOptions.mockClear();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起答题详情"]')!.click(),
    );
    expect(mockMarkedOptions).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="marked-thumbnail"]')).toBeNull();
  } finally {
    mockSheets = { data: [] };
    mockSubject.abilityAnalysis = previous;
    get.mockReturnValue(undefined);
  }
});

it('答题详情在没有逐题与答题卡时给出说明，加载失败可重试，平台已说明时不重复', async () => {
  const get = providerRegistry.get as unknown as jest.Mock;
  try {
    // 加载中保持原样，不提前给结论。
    get.mockReturnValue({ getWatermarkedAnswerSheets: () => undefined });
    mockSheets = { data: undefined, isPending: true };
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('答题详情');
    expect(container.textContent).not.toContain('概览分析');
    expect(container.textContent).not.toContain('平台未提供本科目');
    // 未声明带分数标注答题卡的平台只说明逐题得分缺失。
    get.mockReturnValue(undefined);
    mockSheets = { data: [] };
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('平台未提供本科目的逐题得分。');
    // 七天学堂这类会去取带分数标注答题卡的平台，缺图时把答题卡一并说明。
    get.mockReturnValue({ getWatermarkedAnswerSheets: () => undefined });
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('平台未提供本科目的答题卡与逐题得分。');
    // 平台确实给了答题卡时保持原来的入口。
    mockSheets = {
      data: [{ subject: '化学', url: 'https://example.com/sheet.jpg', watermarked: true }],
    };
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain(
      '平台未提供逐题得分，可查看带分数标注的答题卡（双击放大）：',
    );
    expect(container.textContent).not.toContain('平台未提供本科目');
    // 取答题卡失败时提示并可重试，而不是留白。
    mockSheets = { ...mockSheets, error: new ProviderError('RESTRICTED', 'denied') };
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('答题卡加载失败。');
    expect(container.querySelector('[data-testid="marked-thumbnail"]')).toBeNull();
    await act(async () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent === '重试')!
        .click(),
    );
    expect(mockRefetch).toHaveBeenCalled();
    // 平台自己已说明逐题数据缺失时不再重复一句。
    mockSheets = { data: [] };
    mockSubject.questionNotice = '平台未提供本场科目的逐题数据。';
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('平台未提供本场科目的逐题数据。');
    expect(container.textContent).not.toContain('平台未提供本科目');
  } finally {
    delete mockSubject.questionNotice;
    mockSheets = { data: [] };
    get.mockReturnValue(undefined);
  }
});

it('科目统计：人数与相邻排名同字号，不重复显示单位', async () => {
  await act(async () => root.render(<Subject />));
  expect(container.textContent).not.toContain('学校参考');
  mockStatistics = [
    { scope: '学校参考', participantCount: 584 },
    { scope: '学校', rank: 164, rankMax: 211, estimate: true },
  ];
  await act(async () => root.render(<Subject />));
  expect(container.textContent).toContain('学校参考人数584');
  expect(container.textContent).toContain('学校排名（预估）164~211');
  // 与「科目各范围排名以大字号显示名次，小字号显示总人数」用的是同一套排版约定。
  const big = Array.from(container.querySelectorAll('[data-variant="headlineSmall"]')).map(
    (node) => node.textContent,
  );
  expect(big).toEqual(expect.arrayContaining(['584', '164~211']));
});

it('默认展开作文统计，未提供作文详情接口时也能收起和再展开', async () => {
  mockSubject.reportSections = [essaySection({ score: '41.5', full: '60', avg: '38', max: '55' })!];
  try {
    // Provider 未提供 getEssayDetail 时，统计仍应展示（数据来自科目详情）。
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('个人得分41.5分满分60分年级均分38分最高分55分');
    expect(container.textContent).not.toContain('作文统计');
    expect(container.textContent).not.toContain('正在加载作文题干与作答…');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="收起作文"]')!.click(),
    );
    expect(container.textContent).not.toContain('个人得分');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="展开作文"]')!.click(),
    );
    expect(container.textContent).toContain('个人得分41.5分满分60分年级均分38分最高分55分');
  } finally {
    delete mockSubject.reportSections;
  }
});

it('考试详情顶部提示按单场考试记忆关闭状态', async () => {
  await act(async () => root.render(<Result />));
  expect(container.textContent).not.toContain('等第及对应的百分比');

  const notice = {
    id: 'septnet-union-grade-scope',
    text: '等第及对应的百分比表示的是在学校内的排名比例。',
  };
  mockResult.notice = notice;
  try {
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('等第及对应的百分比表示的是在学校内的排名比例。');
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="关闭提示"]')!.click(),
    );
    expect(container.textContent).not.toContain('等第及对应的百分比');
    // 关闭状态键为「考试 + 提示」：本场不再显示。
    expect(useAppStore.getState().dismissedNotices).toEqual([
      'fictional-exam:septnet-union-grade-scope',
    ]);
    // 换一场考试（不同 examId）时同一条提示仍会出现。
    mockResult.examId = 'fictional-exam-2';
    await act(async () => root.render(<Result />));
    expect(container.textContent).toContain('等第及对应的百分比');
  } finally {
    delete mockResult.notice;
    mockResult.examId = 'fictional-exam';
  }
});

it('多页答题卡只挂载首批缩略图，保留科目页顶部切换入口', async () => {
  mockProviderId = 'zhixue';
  mockAnswerSheets = Array.from({ length: 24 }, (_, i) => ({
    subject: '化学',
    url: `https://example.com/${i}.jpg`,
    watermarked: false,
  }));
  await act(async () => root.render(<Subject />));
  const tab = Array.from(container.querySelectorAll('button')).find(
    (item) => item.textContent === '答题卡',
  )!;
  await act(async () => tab.click());
  expect(container.querySelectorAll('[data-testid="answer-thumbnail"]')).toHaveLength(3);
  expect(container.textContent).toContain('答题卡');
});

it.each([false, true])('智学网答题卡检测到归档时显示恢复入口（预览：%s）', async (preview) => {
  mockProviderId = 'zhixue';
  mockAnswerSheets = [
    { subject: '化学', url: 'https://example.com/archived-page.jpg', watermarked: false },
  ];
  await act(async () => root.render(<Subject />));
  const press = async (label: string) => {
    const button = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (item) => item.textContent === label || item.getAttribute('aria-label') === label,
    )!;
    await act(async () => button.click());
  };
  await press('答题卡');
  if (preview) {
    await press('放大查看第 1 页');
    await press('预览图归档');
  } else {
    await act(async () => {
      container
        .querySelector('[data-testid="answer-thumbnail"]')!
        .dispatchEvent(new Event('error'));
    });
  }
  expect(container.textContent).toContain(mockArchivedSheetColdMessage);
  expect(container.textContent).not.toContain(mockArchivedSheetMessage);
  expect(container.textContent).not.toContain('预览图归档');
  expect(mockArchiveNotice).toHaveBeenCalledWith(
    expect.objectContaining({
      accountId: 'fictional',
      revision: 'r1',
      examId: 'fictional-exam',
      subjectId: 'fictional-subject',
    }),
  );
});

it('单科页分段切换与 FilterChips 逐题筛选', async () => {
  mockSubject.chapterAnalysis = [{ label: '虚构知识章', values: { 得分: '8' } }];
  mockSubject.questions = [
    { id: 'q1', label: '第1题', kind: 'objective', score: 4, maxScore: 4 },
    { id: 'q2', label: '第2题', kind: 'objective', score: 0, maxScore: 4 },
    { id: 'q3', label: '第3题', kind: 'subjective', score: 6, maxScore: 10 },
  ];
  try {
    await act(async () => root.render(<Subject />));
    expect(container.textContent).toContain('知识章节');
    expect(container.textContent).not.toContain('第1题');

    const questionTab = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((btn) => btn.textContent === '逐题明细')!;
    await act(async () => questionTab.click());
    expect(container.textContent).toContain('第1题');
    expect(container.textContent).toContain('第2题');
    expect(container.textContent).toContain('第3题');

    const wrongChip = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === '仅错题',
    )!;
    await act(async () => wrongChip.click());
    expect(container.textContent).not.toContain('第1题');
    expect(container.textContent).toContain('第2题');
    expect(container.textContent).toContain('第3题');

    const objectiveChip = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === '客观题',
    )!;
    await act(async () => objectiveChip.click());
    expect(container.textContent).toContain('第1题');
    expect(container.textContent).toContain('第2题');
    expect(container.textContent).not.toContain('第3题');

    const sheetsTab = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((btn) => btn.textContent === '答题卡')!;
    await act(async () => sheetsTab.click());
    expect(container.textContent).toContain('暂无答题卡');
    expect(container.textContent).not.toContain('打开独立看卷页');
  } finally {
    delete mockSubject.chapterAnalysis;
    delete mockSubject.questions;
  }
});
