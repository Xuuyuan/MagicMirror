/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import {
  BentoCard,
  BottomSheet,
  CollapsibleCard,
  FilterChips,
  ScoreRing,
  SegmentedControl,
} from '@/src/bento';

type DragGesture = { dx: number; dy: number; vy: number };
const mockCreatePanResponder = jest.fn();
const mockSetValue = jest.fn();
const mockResetDrag = jest.fn();

type Root = { render: (node: ReactNode) => void; unmount: () => void };
const { createRoot } = jest.requireActual<{ createRoot: (element: Element) => Root }>(
  'react-dom/client',
);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

jest.mock('react-native', () => ({
  Animated: {
    Value: jest.fn(() => ({ setValue: mockSetValue, stopAnimation: jest.fn() })),
    View: ({ children, style }: { children?: ReactNode; style?: object }) => (
      <div data-animated-style={JSON.stringify(style)}>{children}</div>
    ),
    loop: () => ({ start: jest.fn(), stop: jest.fn() }),
    sequence: () => ({}),
    timing: () => ({}),
    spring: () => ({ start: mockResetDrag }),
  },
  Modal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  PanResponder: {
    create: (callbacks: unknown) => {
      mockCreatePanResponder(callbacks);
      return { panHandlers: {} };
    },
  },
  ScrollView: ({ children, style }: { children?: ReactNode; style?: object }) => (
    <div data-scroll-style={JSON.stringify(style)}>{children}</div>
  ),
  Pressable: ({
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    children,
    disabled,
    onPress,
  }: {
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { expanded?: boolean; selected?: boolean; disabled?: boolean };
    children: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-expanded={accessibilityState?.expanded}
      aria-selected={accessibilityState?.selected}
      disabled={disabled}
      onClick={onPress}
    >
      {typeof children === 'function' ? children({ pressed: false }) : children}
    </button>
  ),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  View: ({
    children,
    accessibilityLabel,
    accessibilityRole,
    style,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    style?: object;
  }) => (
    <div
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      data-style={JSON.stringify(style)}
    >
      {children}
    </div>
  ),
}));

jest.mock('react-native-paper', () => ({
  Button: ({ children, onPress }: { children: ReactNode; onPress?: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
  IconButton: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel?: string;
    onPress?: () => void;
  }) => <button aria-label={accessibilityLabel} onClick={onPress} />,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  useTheme: () => ({ dark: false, colors: {} }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  return function MockMaterialCommunityIcon({ name }: { name: string }) {
    return <span data-icon={name} />;
  };
});

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Circle: (props: Record<string, unknown>) => (
    <circle
      data-dashoffset={String(props.strokeDashoffset ?? '')}
      data-dasharray={String(props.strokeDasharray ?? '')}
    />
  ),
}));

function mount(node: ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('Bento 组件库', () => {
  it('底部弹窗限制高度，列表滚动区与标题和底部入口分开', () => {
    const dismiss = jest.fn();
    const { container, unmount } = mount(
      <BottomSheet visible title="切换账号与学生" onDismiss={dismiss} footer="管理全部账号">
        {Array.from({ length: 20 }, (_, index) => (
          <span key={index}>虚构账号 {index + 1}</span>
        ))}
      </BottomSheet>,
    );
    try {
      const panel = container.querySelector<HTMLElement>('[data-animated-style]')!;
      const list = panel.querySelector<HTMLElement>('[data-scroll-style]')!;
      expect(JSON.parse(panel.parentElement!.dataset.style!)).toContainEqual({ paddingTop: 72 });
      expect(JSON.parse(panel.dataset.animatedStyle!)).toMatchObject({ maxHeight: '100%' });
      expect(JSON.parse(list.dataset.scrollStyle!)).toMatchObject({ flexGrow: 0, flexShrink: 1 });
      expect(list.textContent).toContain('虚构账号 20');
      expect(list.textContent).not.toContain('切换账号与学生');
      expect(list.nextSibling?.textContent).toBe('管理全部账号');
      act(() => container.querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!.click());
      expect(dismiss).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });

  it('底部弹窗只响应标题区的单指下拉，短拖与取消时回弹', () => {
    const dismiss = jest.fn();
    const { unmount } = mount(
      <BottomSheet visible title="切换账号与学生" onDismiss={dismiss}>
        <div>账号列表</div>
      </BottomSheet>,
    );
    try {
      const drag = mockCreatePanResponder.mock.lastCall![0] as {
        onStartShouldSetPanResponder: (event: { nativeEvent: { touches: unknown[] } }) => boolean;
        onPanResponderMove: (_: unknown, gesture: DragGesture) => void;
        onPanResponderRelease: (_: unknown, gesture: DragGesture) => void;
        onPanResponderTerminate: () => void;
      };
      const downward = { dx: 3, dy: 90, vy: 0.2 };
      expect(drag.onStartShouldSetPanResponder({ nativeEvent: { touches: [{}] } })).toBe(true);
      expect(drag.onStartShouldSetPanResponder({ nativeEvent: { touches: [{}, {}] } })).toBe(false);
      drag.onPanResponderMove(null, downward);
      expect(mockSetValue).toHaveBeenLastCalledWith(90);
      drag.onPanResponderRelease(null, { ...downward, dy: 25 });
      drag.onPanResponderRelease(null, { ...downward, dy: -90 });
      drag.onPanResponderRelease(null, { ...downward, dx: 100 });
      drag.onPanResponderTerminate();
      expect(mockResetDrag).toHaveBeenCalledTimes(4);
      expect(dismiss).not.toHaveBeenCalled();
      drag.onPanResponderRelease(null, downward);
      expect(dismiss).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });

  it('CollapsibleCard 整行点击可展开并再次收起', () => {
    const { container, unmount } = mount(
      <CollapsibleCard title="知识章节">
        <span>章节内容</span>
      </CollapsibleCard>,
    );
    expect(container.textContent).not.toContain('章节内容');
    const trigger = container.querySelector('button[aria-label="展开知识章节"]')!;
    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('章节内容');
    const collapseTrigger = container.querySelector('button[aria-label="收起知识章节"]')!;
    act(() => {
      collapseTrigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).not.toContain('章节内容');
    unmount();
  });

  it('SegmentedControl 与 FilterChips 正确反映选中态并触发回调', () => {
    const onSegment = jest.fn();
    const onChip = jest.fn();
    const { container, unmount } = mount(
      <div>
        <SegmentedControl
          value="a"
          onChange={onSegment}
          options={[
            { value: 'a', label: '概览' },
            { value: 'b', label: '逐题' },
          ]}
        />
        <FilterChips
          value="all"
          onChange={onChip}
          options={[
            { value: 'all', label: '全部' },
            { value: 'wrong', label: '仅错题' },
          ]}
        />
      </div>,
    );
    const tabs = container.querySelectorAll('button[role="tab"]');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].getAttribute('aria-selected')).toBe('false');
    act(() => {
      tabs[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onSegment).toHaveBeenCalledWith('b');

    const chipButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => btn.textContent === '仅错题',
    );
    act(() => {
      chipButtons[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onChip).toHaveBeenCalledWith('wrong');
    unmount();
  });

  it('ScoreRing 自动钳制越界和 NaN 进度', () => {
    const { container, unmount } = mount(
      <div>
        <ScoreRing progress={1.5} />
        <ScoreRing progress={Number.NaN} />
      </div>,
    );
    const bars = container.querySelectorAll('div[role="progressbar"]');
    expect(bars[0].getAttribute('aria-label')).toBe('得分率 100%');
    expect(bars[1].getAttribute('aria-label')).toBe('得分率 0%');
    unmount();
  });

  it('BentoCard 支持点击与禁用态', () => {
    const onPress = jest.fn();
    const onDisabledPress = jest.fn();
    const { container, unmount } = mount(
      <div>
        <BentoCard accessibilityLabel="可点击卡片" onPress={onPress}>
          <span>A</span>
        </BentoCard>
        <BentoCard accessibilityLabel="禁用卡片" disabled onPress={onDisabledPress}>
          <span>B</span>
        </BentoCard>
      </div>,
    );
    const btn = container.querySelector('button[aria-label="可点击卡片"]')!;
    const disabledBtn = container.querySelector(
      'button[aria-label="禁用卡片"]',
    ) as HTMLButtonElement;
    expect(disabledBtn.disabled).toBe(true);
    act(() => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onPress).toHaveBeenCalledTimes(1);
    unmount();
  });
});
