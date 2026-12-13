/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { ThemeColorPicker } from '../theme-color-picker';

type Touch = { nativeEvent: { locationX: number; locationY: number } };
type Area = {
  accessibilityLabel?: string;
  accessibilityValue?: { now?: number };
  children?: ReactNode;
  onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
  onResponderGrant?: (event: Touch) => void;
  onResponderMove?: (event: Touch) => void;
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
};
const mockAreas = new Map<string, Area>();
let mockChangeText: (text: string) => void;
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: object) => styles, absoluteFill: {}, hairlineWidth: 1 },
  useWindowDimensions: () => ({ height: 600 }),
  View: (props: Area) => {
    if (props.accessibilityLabel) mockAreas.set(props.accessibilityLabel, props);
    return <div>{props.children}</div>;
  },
}));
jest.mock('react-native-paper', () => ({
  TextInput: ({
    value,
    onChangeText,
    error,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    error: boolean;
  }) => {
    mockChangeText = onChangeText;
    return <input value={value} aria-invalid={error} readOnly />;
  },
}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Defs: ({ children }: { children?: ReactNode }) => <defs>{children}</defs>,
  LinearGradient: ({ children }: { children?: ReactNode }) => (
    <linearGradient>{children}</linearGradient>
  ),
  Rect: () => <rect />,
  Stop: () => <stop />,
}));

const { createRoot } = jest.requireActual<{
  createRoot: (element: Element) => { render: (element: ReactNode) => void; unmount: () => void };
}>('react-dom/client');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('调色盘和手动输入双向同步，无效色值不可应用', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  const change = jest.fn();
  const input = () => container.querySelector('input')!;
  const point = (locationX: number, locationY: number) => ({
    nativeEvent: { locationX, locationY },
  });
  const layout = { nativeEvent: { layout: { width: 180, height: 180 } } };
  try {
    act(() => root.render(<ThemeColorPicker initialHex="#0B57D0" onChange={change} />));
    expect(input().value).toBe('#0B57D0');
    mockAreas.get('色相')!.onLayout!(layout);
    mockAreas.get('饱和度和明度')!.onLayout!(layout);
    act(() => mockAreas.get('色相')!.onResponderGrant!(point(60, 12)));
    act(() => mockAreas.get('饱和度和明度')!.onResponderGrant!(point(180, 0)));
    expect(input().value).toBe('#00FF00');
    act(() => mockAreas.get('饱和度和明度')!.onResponderMove!(point(-20, 90)));
    expect(input().value).toBe('#808080');
    act(() =>
      mockAreas.get('饱和度和明度')!.onAccessibilityAction!({
        nativeEvent: { actionName: 'increment' },
      }),
    );
    expect(input().value).toBe('#8C8C8C');

    act(() => mockChangeText('ff0000'));
    expect(change).toHaveBeenLastCalledWith('#FF0000');
    expect(mockAreas.get('色相')?.accessibilityValue?.now).toBe(0);
    act(() => mockChangeText('#1Z0000'));
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(change).toHaveBeenLastCalledWith(undefined);
    act(() => mockAreas.get('色相')!.onResponderMove!(point(120, 12)));
    expect(input().value).toBe('#0000FF');
    expect(input().getAttribute('aria-invalid')).toBe('false');
    expect(change).toHaveBeenLastCalledWith('#0000FF');
  } finally {
    act(() => root.unmount());
    mockAreas.clear();
  }
});
