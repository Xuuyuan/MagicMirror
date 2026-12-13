import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { defaultSeedColor } from '@/src/theme';
import { setDiagnosticDebugMode } from '@/src/services/diagnostics';
import { isGradeDisplayMode, type GradeDisplayMode } from '@/src/services/score-display';

type Theme = 'system' | 'light' | 'dark';
interface AppState {
  theme: Theme;
  seedColor: string;
  debugMode: boolean;
  showAbsentSubjects: boolean;
  showSubjectRateComparison: boolean;
  showExamStudentName: boolean;
  septnetGradeDisplay: GradeDisplayMode;
  dismissedNotices: string[];
  setShowAbsentSubjects: (show: boolean) => void;
  setShowSubjectRateComparison: (show: boolean) => void;
  setShowExamStudentName: (show: boolean) => void;
  setSeptnetGradeDisplay: (mode: GradeDisplayMode) => void;
  setTheme: (theme: Theme) => void;
  setSeedColor: (seedColor: string) => void;
  toggleDebugMode: () => boolean;
  dismissNotice: (id: string) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  theme: 'system',
  seedColor: defaultSeedColor,
  debugMode: false,
  showAbsentSubjects: true,
  showSubjectRateComparison: true,
  showExamStudentName: true,
  septnetGradeDisplay: 'both',
  dismissedNotices: [],
  setShowAbsentSubjects: (showAbsentSubjects) => set({ showAbsentSubjects }),
  setShowSubjectRateComparison: (showSubjectRateComparison) => set({ showSubjectRateComparison }),
  setShowExamStudentName: (showExamStudentName) => set({ showExamStudentName }),
  setSeptnetGradeDisplay: (septnetGradeDisplay) => set({ septnetGradeDisplay }),
  setTheme: (theme) => set({ theme }),
  setSeedColor: (seedColor) => set({ seedColor }),
  toggleDebugMode: () => {
    const debugMode = !get().debugMode;
    setDiagnosticDebugMode(debugMode);
    set({ debugMode });
    return debugMode;
  },
  dismissNotice: (id) =>
    set((state) =>
      state.dismissedNotices.includes(id)
        ? state
        : { dismissedNotices: [...state.dismissedNotices, id] },
    ),
}));

// 偏好非敏感但体积极小，直接用现成的 SecureStore（避免为 AsyncStorage 新增依赖）。
// zustand persist 中间件与 expo-secure-store 适配在 Hermes 上初始化即崩（undefined is not a function），故手动读写。
const STORAGE_KEY = 'magicmirror.ui.v1';
let hydrationStarted = false;
let hydrated = false;
let applyingSavedPreferences = false;
const preferenceKeys = [
  'theme',
  'seedColor',
  'showAbsentSubjects',
  'showSubjectRateComparison',
  'showExamStudentName',
  'septnetGradeDisplay',
  'dismissedNotices',
] as const;
const changedDuringHydration = new Set<(typeof preferenceKeys)[number]>();
let latestWrite: string | undefined;
let lastWritten: string | undefined;
let writeQueue = Promise.resolve();

function persistPreferences(state: AppState) {
  const payload = JSON.stringify(
    Object.fromEntries(preferenceKeys.map((key) => [key, state[key]])),
  );
  if (latestWrite === payload) return;
  latestWrite = payload;
  writeQueue = writeQueue
    .then(async () => {
      if (latestWrite === payload && lastWritten !== payload) {
        await SecureStore.setItemAsync(STORAGE_KEY, payload);
        lastWritten = payload;
      }
    })
    .catch(() => {
      // 偏好写入失败不阻塞使用。
    });
}

/** 从安全存储恢复显示偏好；幂等，应用启动时调用一次。读不到或损坏时保持默认值。 */
export async function hydratePreferences(): Promise<void> {
  if (hydrationStarted) return;
  hydrationStarted = true;
  try {
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    const record =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    const saved: Partial<AppState> = {
      ...(record.theme === 'system' || record.theme === 'light' || record.theme === 'dark'
        ? { theme: record.theme }
        : {}),
      ...(typeof record.seedColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(record.seedColor)
        ? { seedColor: record.seedColor }
        : {}),
      ...(typeof record.showAbsentSubjects === 'boolean'
        ? { showAbsentSubjects: record.showAbsentSubjects }
        : {}),
      ...(typeof record.showSubjectRateComparison === 'boolean'
        ? { showSubjectRateComparison: record.showSubjectRateComparison }
        : {}),
      ...(typeof record.showExamStudentName === 'boolean'
        ? { showExamStudentName: record.showExamStudentName }
        : {}),
      ...(isGradeDisplayMode(record.septnetGradeDisplay)
        ? { septnetGradeDisplay: record.septnetGradeDisplay }
        : {}),
      ...(Array.isArray(record.dismissedNotices)
        ? {
            dismissedNotices: record.dismissedNotices.filter(
              (item): item is string => typeof item === 'string',
            ),
          }
        : {}),
    };
    if (changedDuringHydration.has('dismissedNotices') && saved.dismissedNotices) {
      saved.dismissedNotices = [
        ...new Set([...saved.dismissedNotices, ...useAppStore.getState().dismissedNotices]),
      ];
    }
    for (const key of changedDuringHydration) {
      if (key !== 'dismissedNotices') delete saved[key];
    }
    applyingSavedPreferences = true;
    useAppStore.setState(saved);
  } catch {
    // 偏好读取失败不影响使用，保持默认值。
  } finally {
    applyingSavedPreferences = false;
    hydrated = true;
    if (changedDuringHydration.size) persistPreferences(useAppStore.getState());
    changedDuringHydration.clear();
  }
}

useAppStore.subscribe((state, previous) => {
  if (applyingSavedPreferences) return;
  const changed = preferenceKeys.filter((key) => state[key] !== previous[key]);
  if (!changed.length) return;
  if (hydrated) persistPreferences(state);
  else changed.forEach((key) => changedDuringHydration.add(key));
});
