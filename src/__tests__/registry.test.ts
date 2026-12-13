import { providerRegistry } from '@/src/providers/registry';
import { capabilitiesSchema } from '@/src/domain/models';

describe('provider contracts', () => {
  it('读取平台名称和其他平台时不初始化未选中的 Provider', () => {
    jest.isolateModules(() => {
      const load = jest.fn(() => jest.requireActual('../providers/zhixue'));
      jest.doMock('../providers/zhixue', load);
      try {
        const { providerRegistry: registry } =
          jest.requireActual<typeof import('../providers/registry')>('../providers/registry');
        expect(registry.catalog.get('zhixue')?.name).toBe('智学网');
        expect(registry.get('septnet')?.metadata.id).toBe('septnet');
        expect(load).not.toHaveBeenCalled();
        const first = registry.get('zhixue');
        expect(first?.metadata.id).toBe('zhixue');
        expect(registry.get('zhixue')).toBe(first);
        expect(load).toHaveBeenCalledTimes(1);
      } finally {
        jest.dontMock('../providers/zhixue');
      }
    });
  });

  it('registers real providers and capabilities', () => {
    const providers = providerRegistry.list();
    expect(providers.map(({ metadata }) => metadata.id)).toEqual([
      ...providerRegistry.catalog.keys(),
    ]);
    for (const provider of providers) {
      const { id, name, remark } = provider.metadata;
      expect(providerRegistry.get(id)).toBe(provider);
      expect(providerRegistry.catalog.get(id)).toEqual({ name, remark });
      expect(capabilitiesSchema.parse(provider.capabilities).results).toBe(true);
    }
    expect(providerRegistry.get('mock')).toBeUndefined();
  });

  it('registers the independent 百分智 provider', () => {
    const provider = providerRegistry.get('bfzks');
    expect(provider?.metadata.name).toContain('百分智');
    expect(provider?.metadata.officialDomain).toBe('https://www.bfzks.com');
  });
});
