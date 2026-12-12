import type { ScoreProviderMetadata } from './types';

export type ProviderLabel = Pick<ScoreProviderMetadata, 'name' | 'remark'>;

/** 账号迁移和平台菜单只需要标识与名称。这里不引入任何平台实现。 */
export const providerLabels = {
  'haofenshu-parent': { name: '好分数家长版' },
  'haofenshu-student': { name: '好分数学生版' },
  septnet: { name: '七天学堂', remark: '七天网络' },
  ruiya: { name: '睿芽' },
  bfzks: { name: '百分智' },
  zhuxuebang: { name: '助学帮', remark: '五岳阅卷' },
  haitunyuejuan: { name: '海豚阅卷' },
  zhixue: { name: '智学网' },
  xiaolixueban: { name: '小力学伴', remark: '好专业/懂你教育' },
} satisfies Record<string, ProviderLabel>;
