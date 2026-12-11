jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/diagnostics', () => ({ setDiagnosticDebugMode: jest.fn() }));

async function freshStore(raw: string | null) {
  jest.resetModules();
  const storage = jest.requireMock<typeof import('expo-secure-store')>('expo-secure-store');
  jest.mocked(storage.getItemAsync).mockResolvedValue(raw);
  const state = jest.requireActual<typeof import('../state/app')>('../state/app');
  return { ...state, storage };
}

it.each([
  null,
  '{"theme":"dark"}',
  '{"showAbsentSubjects":"false","showSubjectRateComparison":"false","septnetGradeDisplay":"invalid"}',
  'invalid json',
])('缺失或无效偏好保留默认显示方式：%s', async (raw) => {
  const { useAppStore, hydratePreferences } = await freshStore(raw);
  await hydratePreferences();
  expect(useAppStore.getState()).toMatchObject({
    showAbsentSubjects: true,
    showSubjectRateComparison: true,
    showExamStudentName: true,
    septnetGradeDisplay: 'both',
  });
});

it('修改偏好保存全部字段，重启后恢复，仍兼容主题设置', async () => {
  const first = await freshStore('{"theme":"dark","seedColor":"#123456"}');
  await first.hydratePreferences();
  first.useAppStore.getState().setShowAbsentSubjects(false);
  first.useAppStore.getState().setShowSubjectRateComparison(false);
  first.useAppStore.getState().setShowExamStudentName(false);
  first.useAppStore.getState().setSeptnetGradeDisplay('percentile');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const calls = jest.mocked(first.storage.setItemAsync).mock.calls;
  const [key, raw] = calls.at(-1)!;
  expect(key).toBe('magicmirror.ui.v1');
  expect(JSON.parse(raw)).toEqual({
    theme: 'dark',
    seedColor: '#123456',
    showAbsentSubjects: false,
    showSubjectRateComparison: false,
    showExamStudentName: false,
    septnetGradeDisplay: 'percentile',
    dismissedNotices: [],
  });
  const second = await freshStore(raw);
  await second.hydratePreferences();
  expect(second.useAppStore.getState()).toMatchObject(JSON.parse(raw));
  const writes = jest.mocked(second.storage.setItemAsync);
  expect(writes).not.toHaveBeenCalled();
  await second.hydratePreferences();
  expect(writes).not.toHaveBeenCalled();
});

it('提示关闭状态（按考试 + 提示键）随偏好保存并在重启后恢复，重复关闭不重复写入', async () => {
  const first = await freshStore(null);
  await first.hydratePreferences();
  first.useAppStore.getState().dismissNotice('septnet-union-grade-scope');
  first.useAppStore.getState().dismissNotice('septnet-union-grade-scope');
  expect(first.useAppStore.getState().dismissedNotices).toEqual(['septnet-union-grade-scope']);
  await Promise.resolve();
  const raw = jest.mocked(first.storage.setItemAsync).mock.calls.at(-1)![1];
  expect(JSON.parse(raw).dismissedNotices).toEqual(['septnet-union-grade-scope']);
  const second = await freshStore(raw);
  await second.hydratePreferences();
  expect(second.useAppStore.getState().dismissedNotices).toEqual(['septnet-union-grade-scope']);
  const broken = await freshStore('{"dismissedNotices":[1,"x",null]}');
  await broken.hydratePreferences();
  expect(broken.useAppStore.getState().dismissedNotices).toEqual(['x']);
});

it('合并异步恢复期间的用户更改，同步只写一次并忽略调试状态', async () => {
  const { useAppStore, hydratePreferences, storage } = await freshStore(null);
  let read!: (value: string) => void;
  jest.mocked(storage.getItemAsync).mockReturnValueOnce(
    new Promise((resolve) => {
      read = resolve;
    }),
  );
  const hydration = hydratePreferences();
  useAppStore.getState().setTheme('light');
  useAppStore.getState().dismissNotice('new');
  read('{"theme":"dark","showAbsentSubjects":false,"dismissedNotices":["old"]}');
  await hydration;
  expect(useAppStore.getState()).toMatchObject({
    theme: 'light',
    showAbsentSubjects: false,
    dismissedNotices: ['old', 'new'],
  });
  const { setDiagnosticDebugMode } =
    jest.requireMock<typeof import('../services/diagnostics')>('../services/diagnostics');
  expect(useAppStore.getState().toggleDebugMode()).toBe(true);
  expect(useAppStore.getState().debugMode).toBe(true);
  expect(useAppStore.getState().toggleDebugMode()).toBe(false);
  expect(useAppStore.getState().debugMode).toBe(false);
  expect(jest.mocked(setDiagnosticDebugMode).mock.calls).toEqual([[true], [false]]);
  await Promise.resolve();
  expect(storage.setItemAsync).toHaveBeenCalledTimes(1);
});
