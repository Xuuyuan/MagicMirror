import type { MD3Theme } from 'react-native-paper';
import { bentoTokens, defaultSeedColor, schemeColors, scoreRateColors } from '@/src/theme';

describe('主题色生成', () => {
  it('基于种子色生成浅色/深色方案，且主色随种子与明暗变化', () => {
    const blueLight = schemeColors('#0B57D0', false);
    const blueDark = schemeColors('#0B57D0', true);
    const pinkLight = schemeColors('#C2185B', false);
    expect(blueLight.background).not.toBe(blueDark.background);
    expect(blueLight.primary).not.toBe(blueDark.primary);
    expect(blueLight.primary).not.toBe(pinkLight.primary);
    expect(blueLight.elevation?.level1).toBeTruthy();
    expect(blueDark.elevation?.level2).toBeTruthy();
    expect(pinkLight.elevation?.level1).toBeTruthy();
  });

  it('非法种子色回退默认蓝且不抛错', () => {
    const fallback = schemeColors('#GGGGGG', false);
    const expected = schemeColors(defaultSeedColor, false);
    expect(fallback.primary).toBe(expected.primary);
  });

  it('接受不带 # 的六位十六进制', () => {
    expect(schemeColors('0B57D0', false).primary).toBe(schemeColors('#0B57D0', false).primary);
  });
});

describe('Bento 令牌与语义色', () => {
  it('精简 mock theme 下安全回退并区分浅色与深色语义色', () => {
    const light = bentoTokens({ dark: false, colors: {} } as MD3Theme);
    const dark = bentoTokens({ dark: true, colors: {} } as MD3Theme);
    expect(light.canvas).toBe('#F6F7FA');
    expect(light.card).toBe('#FFFFFF');
    expect(dark.canvas).toBe('#111318');
    expect(dark.card).toBe('#1B1D23');
    expect(light.good).not.toBe(dark.good);
  });

  it('scoreRateColors 按得分率区间返回对应语义色并处理非有限值', () => {
    const tokens = bentoTokens({ dark: false, colors: {} } as MD3Theme);
    expect(scoreRateColors(0.9, tokens).fg).toBe(tokens.good);
    expect(scoreRateColors(0.75, tokens).fg).toBe(tokens.accent);
    expect(scoreRateColors(0.62, tokens).fg).toBe(tokens.warn);
    expect(scoreRateColors(0.4, tokens).fg).toBe(tokens.bad);
    expect(scoreRateColors(Number.NaN, tokens).fg).toBe(tokens.accent);
  });
});
