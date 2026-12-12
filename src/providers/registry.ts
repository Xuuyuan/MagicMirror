import type { ScoreProvider } from './types';
import { providerLabels, type ProviderLabel } from './catalog';

// Metro 需要静态可解析的路径。同步 get 首次使用时才执行模块，后续复用其导出实例。
/* eslint-disable @typescript-eslint/no-require-imports -- 保持 Provider 同步调用契约并推迟模块初始化 */
const loaders = {
  'haofenshu-parent': () =>
    (require('./haofenshu') as typeof import('./haofenshu')).haofenshuParentProvider,
  'haofenshu-student': () =>
    (require('./haofenshu') as typeof import('./haofenshu')).haofenshuStudentProvider,
  septnet: () => (require('./septnet') as typeof import('./septnet')).septnetProvider,
  ruiya: () => (require('./ruiya') as typeof import('./ruiya')).ruiyaProvider,
  bfzks: () => (require('./bfzks') as typeof import('./bfzks')).bfzksProvider,
  zhuxuebang: () => (require('./zhuxuebang') as typeof import('./zhuxuebang')).zhuxuebangProvider,
  haitunyuejuan: () =>
    (require('./haitunyuejuan') as typeof import('./haitunyuejuan')).haitunyuejuanProvider,
  zhixue: () => (require('./zhixue') as typeof import('./zhixue')).zhixueProvider,
  xiaolixueban: () =>
    (require('./xiaolixueban') as typeof import('./xiaolixueban')).xiaolixuebanProvider,
} satisfies Record<keyof typeof providerLabels, () => ScoreProvider>;
/* eslint-enable @typescript-eslint/no-require-imports */

const catalog: ReadonlyMap<string, ProviderLabel> = new Map(Object.entries(providerLabels));
const byId = new Map<string, () => ScoreProvider>(Object.entries(loaders));

export const providerRegistry = {
  catalog,
  get(id: string) {
    return byId.get(id)?.();
  },
  list() {
    return Array.from(byId.values(), (load) => load());
  },
};
