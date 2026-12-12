/** @jest-environment jsdom */
import { act, type ReactNode } from 'react';
import { SheetViewerModal } from '../sheet-image';
import type { AnswerSheet } from '../domain/models';
import { fetchSheetImage, sheetImageErrorMessage } from '../services/sheet-images';

type ImageProps = {
  source: { uri: string };
  style: Record<string, unknown>;
  onLoad: (event: { nativeEvent: { source: { width: number; height: number } } }) => void;
  onError: () => void;
};
type ViewProps = {
  children?: ReactNode;
  style?: Record<string, unknown> | Record<string, unknown>[];
  onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
};
type PanConfig = {
  onPanResponderGrant: (event: unknown) => void;
  onPanResponderRelease: (event: unknown, state?: { dx: number; dy: number }) => void;
  onPanResponderMove: (event: unknown, state: unknown) => void;
  onPanResponderTerminate: () => void;
};
const mockImages: ImageProps[] = [];
const mockViews: ViewProps[] = [];
const mockPans: PanConfig[] = [];
jest.mock('../services/sheet-images', () => ({
  fetchSheetImage: jest.fn(async (uri: string) => uri),
  sheetImageErrorMessage: jest.fn(async () => '该考试的图片已被平台归档，暂时无法读取'),
  sheetImageFailureMessage: '图片无法加载或与作答区域不匹配，请关闭后重新获取。',
}));
const mockPrefetch = jest.fn((_url: string, onId: (id: number) => void) => {
  onId(42);
  return new Promise<boolean>(() => {});
});
const mockAbortPrefetch = jest.fn();
jest.mock('react-native', () => ({
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
    visible ? <div>{children}</div> : null,
  View: (props: ViewProps) => {
    mockViews.push(props);
    return <div data-style={JSON.stringify(props.style)}>{props.children}</div>;
  },
  Image: Object.assign(
    (props: ImageProps) => {
      mockImages.push(props);
      return <span data-source={props.source.uri} />;
    },
    {
      prefetch: (url: string, onId: (id: number) => void) => mockPrefetch(url, onId),
      abortPrefetch: (id: number) => mockAbortPrefetch(id),
    },
  ),
  StatusBar: () => null,
  useWindowDimensions: () => ({ width: 400, height: 800 }),
  PanResponder: {
    create: (config: PanConfig) => {
      mockPans.push(config);
      return { panHandlers: {} };
    },
  },
}));
jest.mock('react-native-paper', () => ({
  ActivityIndicator: () => <span>loading</span>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Button: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button onClick={onPress} disabled={disabled} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
const { createRoot } = jest.requireActual<{
  createRoot: (element: Element) => { render: (element: ReactNode) => void; unmount: () => void };
}>('react-dom/client');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sheets: AnswerSheet[] = [0, 0.1, 0.2].map((offset) => ({
  subject: '虚构作文',
  url: 'https://fictional.example/page.jpg?signature=fictional',
  watermarked: false,
  region: { x: offset, y: offset, width: 0.8, height: 0.8, sourceAspectRatio: 10 / 7 },
}));
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  mockImages.length = 0;
  mockViews.length = 0;
  mockPans.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  jest.useRealTimers();
});
const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
it('只预取相邻一张受保护图片，关闭时取消并沿用账号缓存', async () => {
  jest.useFakeTimers();
  const pages = [1, 2, 3].map((n) => ({
    ...sheets[0],
    region: undefined,
    url: 'https://fictional.example/' + n + '.jpg',
    headers: { Authorization: 'fictional' },
  }));
  const fetch = jest.mocked(fetchSheetImage);
  fetch.mockClear();
  await act(async () =>
    root.render(
      <SheetViewerModal sheets={pages} cacheAccountId="fictional-owner" onDismiss={jest.fn()} />,
    ),
  );
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([pages[0].url]);
  await act(async () => {
    jest.advanceTimersByTime(410);
  });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([pages[0].url, pages[1].url]);
  const request = fetch.mock.calls[1][4];
  expect(request?.accountId).toBe('fictional-owner');
  expect(request?.signal?.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(request?.signal?.aborted).toBe(true);
});

it('预取页变为当前页时保留进行中的独立下载，离开该页时释放', async () => {
  jest.useFakeTimers();
  const pages = [1, 2].map((n) => ({
    ...sheets[0],
    region: undefined,
    url: 'https://fictional.example/' + n + '.jpg',
    downloadWithoutCredentials: true,
  }));
  const fetch = jest.mocked(fetchSheetImage);
  fetch.mockClear();
  await act(async () =>
    root.render(
      <SheetViewerModal
        sheets={pages}
        kind="答题详情"
        cacheAccountId="owner"
        onDismiss={jest.fn()}
      />,
    ),
  );
  fetch.mockImplementationOnce(() => new Promise<string>(() => {}));
  await act(async () => {
    jest.advanceTimersByTime(410);
  });
  const prefetch = fetch.mock.calls[1][4]?.signal;
  await act(async () => button('下一作答区域').click());
  expect(fetch.mock.calls[2][0]).toBe(pages[1].url);
  expect(prefetch?.aborted).toBe(false);
  await act(async () => button('上一作答区域').click());
  expect(prefetch?.aborted).toBe(true);
});

it('快速反向翻页只预取前一张，关闭时取消 Android 请求', async () => {
  jest.useFakeTimers();
  const pages = [0, 1, 2, 3].map((n) => ({
    ...sheets[0],
    region: undefined,
    url: 'https://fictional.example/' + n + '.jpg',
  }));
  await act(async () =>
    root.render(
      <SheetViewerModal
        sheets={pages}
        initialIndex={2}
        kind="答题详情"
        cacheAccountId="owner"
        onDismiss={jest.fn()}
      />,
    ),
  );
  await act(async () => button('上一作答区域').click());
  await act(async () => {
    jest.advanceTimersByTime(410);
  });
  expect(mockPrefetch.mock.calls.map(([url]) => url)).toEqual([pages[0].url]);
  await act(async () => root.render(null));
  expect(mockAbortPrefetch).toHaveBeenCalledWith(42);
});

async function loadRegion() {
  await act(async () =>
    mockImages.at(-1)!.onLoad({ nativeEvent: { source: { width: 1000, height: 700 } } }),
  );
  const clip = [...mockViews]
    .reverse()
    .find(
      (view) =>
        Array.isArray(view.style) && view.style.some((style) => style.overflow === 'hidden'),
    )!;
  await act(async () => clip.onLayout!({ nativeEvent: { layout: { width: 800, height: 560 } } }));
}

it('shows all three regions in order, keeps the signed original unchanged and resets zoom between regions', async () => {
  await act(async () =>
    root.render(<SheetViewerModal sheets={sheets} kind="答题详情" onDismiss={jest.fn()} />),
  );
  expect(container.textContent).toContain('区域 1 / 3');
  expect(button('上一作答区域').disabled).toBe(true);
  await loadRegion();
  expect(mockImages.at(-1)!.style).toMatchObject({ width: 1000, height: 700, left: 0, top: 0 });
  const touch = { nativeEvent: { pageX: 200, pageY: 400, touches: [{ pageX: 200, pageY: 400 }] } };
  await act(async () => {
    mockPans.at(-1)!.onPanResponderGrant(touch);
    mockPans.at(-1)!.onPanResponderRelease(touch);
    mockPans.at(-1)!.onPanResponderGrant(touch);
  });
  const transform = () =>
    [...mockViews].reverse().find((view) => !Array.isArray(view.style) && view.style?.transform)
      ?.style as { transform: { scale?: number }[] };
  expect(transform().transform[2].scale).toBe(1);
  await act(async () => button('下一作答区域').click());
  expect(container.textContent).toContain('区域 2 / 3');
  await loadRegion();
  expect(transform().transform[2].scale).toBe(0.5);
  expect(mockImages.at(-1)!.style).toMatchObject({ left: -100, top: -70 });
  await act(async () => button('下一作答区域').click());
  await loadRegion();
  expect(container.textContent).toContain('区域 3 / 3');
  expect(button('下一作答区域').disabled).toBe(true);
  expect(mockImages.at(-1)!.style).toMatchObject({ left: -200, top: -140 });
  expect(mockImages.every((image) => image.source.uri === sheets[0].url)).toBe(true);
  await act(async () => button('上一作答区域').click());
  expect(container.textContent).toContain('区域 2 / 3');
});

it('长图集连续翻页时不再读取无关页地址', async () => {
  const readDistant = jest.fn((index: number) => `https://fictional.example/${index}.jpg`);
  const pages = Array.from({ length: 100 }, (_, index) => {
    const page = { ...sheets[0] };
    if (index >= 5) Object.defineProperty(page, 'url', { get: () => readDistant(index) });
    return page;
  });
  await act(async () =>
    root.render(<SheetViewerModal sheets={pages} kind="答题详情" onDismiss={jest.fn()} />),
  );
  expect(readDistant).toHaveBeenCalledTimes(95);
  readDistant.mockClear();
  for (let i = 0; i < 3; i++) await act(async () => button('下一作答区域').click());
  expect(container.textContent).toContain('区域 4 / 100');
  expect(readDistant).not.toHaveBeenCalled();
});

it('resets to the first region when another question is selected', async () => {
  await act(async () =>
    root.render(<SheetViewerModal sheets={sheets} kind="答题详情" onDismiss={jest.fn()} />),
  );
  await act(async () => button('下一作答区域').click());
  const next = [{ ...sheets[0], url: 'https://fictional.example/different.jpg' }, { ...sheets[1] }];
  await act(async () =>
    root.render(<SheetViewerModal sheets={next} kind="答题详情" onDismiss={jest.fn()} />),
  );
  expect(container.textContent).toContain('区域 1 / 2');
});

it('从点开的原卷页开始，横滑切页且保留当前页的长按保存', async () => {
  jest.useFakeTimers();
  const papers = sheets.map(({ region: _region, ...sheet }, index) => ({
    ...sheet,
    url: `https://fictional.example/paper-${index + 1}.jpg`,
  }));
  const save = jest.fn();
  await act(async () =>
    root.render(
      <SheetViewerModal
        sheets={papers}
        initialIndex={1}
        subjectName="语文"
        kind="原卷"
        onDismiss={jest.fn()}
        onLongPress={save}
      />,
    ),
  );
  expect(container.textContent).toContain('语文-原卷 (2/3)');
  expect(container.textContent).toContain('双指缩放，长按保存');
  expect(button('图片操作')).toBeNull();

  const point = { pageX: 200, pageY: 400 };
  const touch = { nativeEvent: { ...point, touches: [point] } };
  const twoTouches = {
    nativeEvent: { ...point, touches: [point, { pageX: 260, pageY: 400 }] },
  };
  async function swipe(dx: number, dy = 0) {
    const pan = mockPans.at(-1)!;
    await act(async () => {
      pan.onPanResponderGrant(touch);
      pan.onPanResponderMove(touch, { dx, dy });
      pan.onPanResponderRelease(touch, { dx, dy });
    });
  }
  await swipe(-16);
  await swipe(-60, 140);
  const pan = mockPans.at(-1)!;
  await act(async () => {
    pan.onPanResponderGrant(touch);
    pan.onPanResponderMove(twoTouches, { dx: -100, dy: 0 });
    pan.onPanResponderRelease(touch, { dx: -100, dy: 0 });
    pan.onPanResponderGrant(touch);
    pan.onPanResponderMove(touch, { dx: -100, dy: 0 });
    pan.onPanResponderTerminate();
    jest.advanceTimersByTime(501);
  });
  expect(container.textContent).toContain('语文-原卷 (2/3)');
  expect(save).not.toHaveBeenCalled();
  await swipe(-100);
  expect(container.textContent).toContain('语文-原卷 (3/3)');
  await swipe(-100);
  expect(container.textContent).toContain('语文-原卷 (3/3)');
  await swipe(100);
  expect(container.textContent).toContain('语文-原卷 (2/3)');
  expect(container.querySelector('[data-source]')?.getAttribute('data-source')).toBe(papers[1].url);
  await act(async () => {
    mockPans.at(-1)!.onPanResponderGrant(touch);
    jest.advanceTimersByTime(501);
  });
  expect(save).toHaveBeenCalledWith(papers[1]);
});

it.each([false, true])(
  'retries the same URL with new request headers and discards the old failure (region: %s)',
  async (region) => {
    const oldSheet = {
      ...sheets[0],
      region: region ? sheets[0].region : undefined,
      headers: { Referer: 'https://fictional.example/old' },
    };
    const nextSheet = { ...oldSheet, headers: { Referer: 'https://fictional.example/new' } };
    const onDismiss = jest.fn();
    await act(async () => root.render(<SheetViewerModal sheet={oldSheet} onDismiss={onDismiss} />));
    const oldImage = mockImages.at(-1)!;
    await act(async () => oldImage.onError());
    expect(container.textContent).toContain('已被平台归档');

    await act(async () =>
      root.render(<SheetViewerModal sheet={nextSheet} onDismiss={onDismiss} />),
    );
    expect(fetchSheetImage).toHaveBeenLastCalledWith(
      nextSheet.url,
      nextSheet.headers,
      false,
      undefined,
      expect.objectContaining({ signal: expect.anything() }),
    );
    const nextImage = mockImages.at(-1)!;
    expect(nextImage).not.toBe(oldImage);
    if (region) await loadRegion();
    else
      await act(async () =>
        nextImage.onLoad({ nativeEvent: { source: { width: 1000, height: 700 } } }),
      );
    await act(async () => oldImage.onError());
    expect(container.querySelector('[data-source]')).not.toBeNull();
    expect(container.textContent).not.toContain('已被平台归档');
  },
);

it('skips image renders when dragging at fit-to-screen without scrollable overflow', async () => {
  const sheet = { ...sheets[0], region: undefined };
  await act(async () => root.render(<SheetViewerModal sheet={sheet} onDismiss={jest.fn()} />));
  await act(async () =>
    mockImages.at(-1)!.onLoad({ nativeEvent: { source: { width: 1200, height: 2400 } } }),
  );
  const touch = { nativeEvent: { pageX: 200, pageY: 400, touches: [{ pageX: 200, pageY: 400 }] } };
  const pan = mockPans.at(-1)!;
  const renders = mockImages.length;
  await act(async () => pan.onPanResponderGrant(touch));
  for (const dx of [10, 20, 30]) {
    await act(async () => pan.onPanResponderMove(touch, { dx, dy: 0 }));
  }
  await act(async () => pan.onPanResponderRelease(touch));
  expect(mockImages).toHaveLength(renders);
});

it('does not offer saving a clipped preview as if it were the whole source; full-image long press is preserved', async () => {
  jest.useFakeTimers();
  const onLongPress = jest.fn();
  await act(async () =>
    root.render(
      <SheetViewerModal sheets={sheets} onDismiss={jest.fn()} onLongPress={onLongPress} />,
    ),
  );
  const touch = { nativeEvent: { pageX: 200, pageY: 400, touches: [{ pageX: 200, pageY: 400 }] } };
  await act(async () => {
    mockPans.at(-1)!.onPanResponderGrant(touch);
    jest.advanceTimersByTime(501);
  });
  expect(onLongPress).not.toHaveBeenCalled();
  const whole: AnswerSheet = { subject: '虚构整页', url: sheets[0].url, watermarked: false };
  await act(async () =>
    root.render(<SheetViewerModal sheet={whole} onDismiss={jest.fn()} onLongPress={onLongPress} />),
  );
  expect(container.textContent).not.toContain('下一区域');
  await act(async () => {
    mockPans.at(-1)!.onPanResponderGrant(touch);
    jest.advanceTimersByTime(501);
  });
  expect(onLongPress).toHaveBeenCalledWith(whole);
});

it('reports mismatched source dimensions instead of displaying an incorrect crop', async () => {
  const dismiss = jest.fn();
  await act(async () => root.render(<SheetViewerModal sheets={sheets} onDismiss={dismiss} />));
  await act(async () =>
    mockImages.at(-1)!.onLoad({ nativeEvent: { source: { width: 700, height: 1000 } } }),
  );
  expect(container.textContent).toContain('图片无法加载或与作答区域不匹配');
  await act(async () =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent === '关闭预览')!
      .click(),
  );
  expect(dismiss).toHaveBeenCalledTimes(1);
});

it.each([true, false])('归档图片显示错误并可关闭预览，停止转圈（分区：%s）', async (region) => {
  const dismiss = jest.fn();
  const sheet = { ...sheets[0], region: region ? sheets[0].region : undefined };
  await act(async () => root.render(<SheetViewerModal sheet={sheet} onDismiss={dismiss} />));
  await act(async () => mockImages.at(-1)!.onError());
  expect(sheetImageErrorMessage).toHaveBeenCalledWith(sheet.url);
  expect(container.textContent).toContain('已被平台归档');
  expect(container.textContent).not.toContain('loading');
  await act(async () =>
    Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent === '关闭预览')!
      .click(),
  );
  expect(dismiss).toHaveBeenCalledTimes(1);
});
