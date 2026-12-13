import { formatRankText, formatRanking } from '@/src/services/ranking';

it('formatRanking 仅在上下界不同时展示区间', () => {
  expect(formatRanking({ rank: 40, rankMax: 40 })).toBe('40');
  expect(formatRanking({ rank: 40, rankMax: 50 })).toBe('40~50');
  expect(formatRanking({ rank: 40 })).toBe('40');
});

it('formatRankText 仅折叠相同端点，保留人数后缀和官方标签', () => {
  expect(formatRankText('40~40')).toBe('40');
  expect(formatRankText('40～40/40人')).toBe('40/40人');
  expect(formatRankText('1~20')).toBe('1~20');
  expect(formatRankText('A')).toBe('A');
});
