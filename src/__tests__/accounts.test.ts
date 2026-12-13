import { QueryClient } from '@tanstack/react-query';
import {
  authenticateAccount,
  removeSavedAccount,
  withAccount,
  type PersistAuthenticatedAccount,
} from '@/src/services/accounts';
import { clearPlatformCookies } from '@/src/services/platform-cookies';
import { answerSheetsQueryOptions } from '@/src/services/queries';
import { accountStorage } from '@/src/storage/accounts';
import { providerRegistry } from '@/src/providers/registry';
import { ProviderError, type AuthSession, type LocalAccount } from '@/src/domain/models';

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'fictional-uuid') }));
jest.mock('@/src/services/platform-cookies', () => ({ clearPlatformCookies: jest.fn() }));
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    setItemAsync: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    deleteItemAsync: jest.fn(async (key: string) => {
      values.delete(key);
    }),
  };
});

const base: LocalAccount = {
  id: 'fictional-account',
  revision: 'r1',
  label: '虚构',
  providerId: 'haofenshu-parent',
  login: 'fictional',
  authMode: 'token',
  session: { providerId: 'haofenshu-parent', accountId: 'fictional', accessToken: 'TEST_TOKEN' },
};
afterEach(() => jest.restoreAllMocks());
it('保存小程序通道并在失效后沿原通道恢复；切换失败保留原配置', async () => {
  const provider = providerRegistry.get('septnet')!;
  const session = { providerId: 'septnet', accountId: 'fictional', accessToken: 'TEST_TOKEN' };
  const login = jest.spyOn(provider, 'authenticateWithMethod').mockResolvedValue(session);
  const appLogin = jest.spyOn(provider, 'authenticate');
  const account = await authenticateAccount({
    label: '虚构',
    providerId: 'septnet',
    login: 'fictional',
    password: 'fictional-password',
    loginMethod: 'miniapp',
  });
  await accountStorage.save({ ...account, session: { ...session, expiresAt: 0 } });
  expect((await accountStorage.load(account.id))?.loginMethod).toBe('miniapp');
  await withAccount(account.id, async () => []);
  expect(login).toHaveBeenLastCalledWith('fictional', 'fictional-password', 'miniapp');
  expect(appLogin).not.toHaveBeenCalled();
  login.mockRejectedValue(new ProviderError('INVALID_CREDENTIALS', 'fictional failure'));
  await expect(
    authenticateAccount({
      id: account.id,
      label: '虚构',
      providerId: 'septnet',
      login: 'fictional',
      loginMethod: 'app',
    }),
  ).rejects.toThrow('fictional failure');
  expect((await accountStorage.load(account.id))?.loginMethod).toBe('miniapp');
});
/** 好分数家长版登录后会列出绑定学生；这些用例只关心账号服务，替身掉真实网络请求。 */
function stubProfileLookup() {
  const provider = providerRegistry.get('haofenshu-parent')!;
  jest.spyOn(provider, 'getProfiles').mockResolvedValue([]);
}

it('persists token mode in secure storage and stops reusing a confirmed expired token', async () => {
  await accountStorage.save(base);
  const operation = jest.fn(async () => {
    throw new ProviderError('SESSION_EXPIRED', 'expired');
  });
  await expect(withAccount(base.id, operation)).rejects.toThrow('Token 已失效');
  expect((await accountStorage.load(base.id))?.session?.expiresAt).toBe(0);
  await expect(withAccount(base.id, operation)).rejects.toThrow('Token 已失效');
  expect(operation).toHaveBeenCalledTimes(1);
});

it('rejects an exam operation started with an obsolete account revision', async () => {
  await accountStorage.save({ ...base, revision: 'r2' });
  const operation = jest.fn(async () => []);
  await expect(withAccount(base.id, operation, undefined, base.revision)).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
  expect(operation).not.toHaveBeenCalled();
});

it('preserves the saved password when an account is edited with a blank password', async () => {
  await accountStorage.save({ ...base, authMode: 'password', password: 'fictional-password' });
  const provider = providerRegistry.get(base.providerId)!;
  const login = jest.spyOn(provider, 'authenticate').mockResolvedValue(base.session!);
  stubProfileLookup();
  const account = await authenticateAccount({
    id: base.id,
    label: base.label,
    providerId: base.providerId,
    login: base.login,
    password: '',
  });
  expect(login).toHaveBeenCalledWith(base.login, 'fictional-password');
  expect(account.password).toBe('fictional-password');
});

it('replaces a token without retaining the old password', async () => {
  await accountStorage.save({ ...base, authMode: 'password', password: 'fictional-password' });
  const provider = providerRegistry.get(base.providerId)!;
  jest
    .spyOn(provider, 'authenticateWithToken')
    .mockResolvedValue({ ...base.session!, accessToken: 'NEW_TEST_TOKEN' });
  stubProfileLookup();
  const account = await authenticateAccount({
    id: base.id,
    label: base.label,
    providerId: base.providerId,
    login: base.login,
    token: 'NEW_TEST_TOKEN',
  });
  expect(account.authMode).toBe('token');
  expect(account.password).toBeUndefined();
  await accountStorage.save(account);
  const operation = jest.fn(async () => []);
  await expect(withAccount(base.id, operation)).resolves.toEqual([]);
  expect(operation.mock.calls).toHaveLength(1);
});

it.each([false, true])(
  'reuses the verified student profile when editing an account (switch needed: %s)',
  async (needsSwitch) => {
    const originalProfile = { id: 'student-a', displayName: '虚构学生旧资料' };
    const verifiedProfile = { ...originalProfile, displayName: '虚构学生新资料', selected: true };
    await accountStorage.save({
      ...base,
      authMode: 'password',
      password: 'fictional-password',
      selectedProfile: originalProfile,
    });
    const provider = providerRegistry.get(base.providerId)!;
    const newSession = { ...base.session!, accessToken: 'FICTIONAL_NEW_TOKEN' };
    jest.spyOn(provider, 'authenticate').mockResolvedValue(newSession);
    const select = jest.spyOn(provider, 'selectProfile').mockResolvedValue(newSession);
    const profiles = jest.spyOn(provider, 'getProfiles').mockResolvedValue([verifiedProfile]);
    if (needsSwitch)
      profiles.mockResolvedValueOnce([
        { id: 'student-b', displayName: '另一位虚构学生', selected: true },
      ]);

    const updated = await authenticateAccount({
      id: base.id,
      providerId: base.providerId,
      label: '虚构备注',
      login: base.login,
    });

    expect(updated.selectedProfile).toEqual(verifiedProfile);
    expect(profiles).toHaveBeenCalledTimes(needsSwitch ? 2 : 1);
    if (needsSwitch) expect(select).toHaveBeenCalledWith(newSession, originalProfile.id);
    else expect(select).not.toHaveBeenCalled();
  },
);

it.each(['删除', '替换', '退出'] as const)(
  '旧编辑仍在认证时执行%s，迟到结果不会恢复旧配置',
  async (action) => {
    const original = { ...base, id: `edit-${action}`, password: 'fictional-password' };
    await accountStorage.save(original);
    const provider = providerRegistry.get(original.providerId)!;
    stubProfileLookup();
    let finish!: (session: AuthSession) => void;
    const pending = new Promise<AuthSession>((resolve) => {
      finish = resolve;
    });
    let started!: () => void;
    const authStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    jest.spyOn(provider, 'authenticate').mockImplementationOnce(async () => {
      started();
      return pending;
    });
    const save: PersistAuthenticatedAccount = async (...args) => {
      if (!(await accountStorage.saveAuthenticated(...args)))
        throw new ProviderError('RESTRICTED', '账号已变更');
    };
    const persist = jest.fn(save);
    const controller = new AbortController();
    const editing = authenticateAccount(
      {
        id: original.id,
        expectedRevision: original.revision,
        label: '迟到的编辑',
        login: original.login,
        providerId: original.providerId,
      },
      persist,
      controller.signal,
    );
    await authStarted;

    if (action === '删除') await accountStorage.remove(original.id);
    if (action === '替换') await accountStorage.save({ ...original, revision: 'r3' });
    if (action === '退出') controller.abort();
    finish({ ...original.session!, accessToken: 'FICTIONAL_LATE_TOKEN' });

    if (action === '退出') {
      await expect(editing).rejects.toMatchObject({ name: 'AbortError' });
      expect(persist).not.toHaveBeenCalled();
    } else {
      await expect(editing).rejects.toMatchObject({ code: 'RESTRICTED' });
    }
    expect(await accountStorage.load(original.id)).toEqual(
      action === '删除'
        ? null
        : { ...original, revision: action === '替换' ? 'r3' : original.revision },
    );
  },
);

it('does not mark a token expired on transient network errors', async () => {
  await accountStorage.save(base);
  await expect(
    withAccount(base.id, async () => {
      throw new ProviderError('NETWORK', 'network');
    }),
  ).rejects.toMatchObject({ code: 'NETWORK' });
  expect((await accountStorage.load(base.id))?.session?.expiresAt).toBeUndefined();
});

it('does not recover or retry after the query has been cancelled', async () => {
  await accountStorage.save(base);
  const controller = new AbortController();
  controller.abort();
  const operation = jest.fn(async () => []);
  await expect(withAccount(base.id, operation, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(operation).not.toHaveBeenCalled();
});

it('does not overwrite a newer session when invalidating an old token', async () => {
  await accountStorage.save({
    ...base,
    session: { ...base.session!, accessToken: 'NEW_TEST_TOKEN' },
  });
  expect(
    await accountStorage.updateSession(
      base.id,
      base.revision,
      { ...base.session!, expiresAt: 0 },
      'TEST_TOKEN',
    ),
  ).toBe(false);
  expect((await accountStorage.load(base.id))?.session?.accessToken).toBe('NEW_TEST_TOKEN');
});

describe('百分智共享 Cookie 会话', () => {
  const savedAccount = (login: string): LocalAccount => ({
    id: login,
    revision: `revision-${login}`,
    providerId: 'bfzks',
    label: '虚构账号',
    login,
    authMode: 'password',
    password: 'fictional-password',
    session: { providerId: 'bfzks', accountId: login, accessToken: 'fictional-saved-cookie' },
  });

  function setupCookieJar() {
    const provider = providerRegistry.get('bfzks')!;
    let owner: string | undefined;
    const clear = jest.mocked(clearPlatformCookies);
    clear.mockReset().mockImplementation(async () => {
      owner = undefined;
    });
    const login = jest.spyOn(provider, 'authenticate').mockImplementation(async (accountId) => {
      expect(owner).toBeUndefined();
      owner = accountId;
      return { providerId: 'bfzks', accountId, accessToken: 'fictional-runtime-cookie' };
    });
    return { provider, clear, login, current: () => owner };
  }

  beforeEach(async () => accountStorage.clear([]));

  it('串行读取存量账号，不把其他账号的报表记入当前账号', async () => {
    const { clear, login, current } = setupCookieJar();
    const first = savedAccount('legacy-first');
    const second = savedAccount('legacy-second');
    await accountStorage.save(first);
    await accountStorage.save(second);
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    let release!: () => void;
    const deferred = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstQuery = withAccount(first.id, async () => {
      ready();
      await deferred;
      return current();
    });
    await started;
    const secondQuery = withAccount(second.id, async () => current());
    release();
    await expect(Promise.all([firstQuery, secondQuery])).resolves.toEqual([
      first.login,
      second.login,
    ]);
    expect(login.mock.calls.map(([account]) => account)).toEqual([first.login, second.login]);
    expect(clear.mock.calls).toEqual([[true], [true]]);
    await removeSavedAccount(first.id);
    expect(clear).toHaveBeenCalledTimes(2);
    await expect(withAccount(second.id, async () => current())).resolves.toBe(second.login);
    expect(login).toHaveBeenCalledTimes(2);
    await removeSavedAccount(second.id);
    expect(clear).toHaveBeenLastCalledWith();
    expect(current()).toBeUndefined();
  });

  it('两个新增请求重叠时只保存首个账号，第二个请求不进入平台登录', async () => {
    const { login } = setupCookieJar();
    const input = { providerId: 'bfzks', label: '虚构账号', password: 'fictional-password' };
    const persist = (account: LocalAccount) => accountStorage.save(account, true);
    const first = authenticateAccount({ ...input, login: 'new-first' }, persist);
    const second = authenticateAccount({ ...input, login: 'new-second' }, persist);
    await expect(first).resolves.toMatchObject({ login: 'new-first' });
    await expect(second).rejects.toMatchObject({ code: 'RESTRICTED' });
    expect(login).toHaveBeenCalledTimes(1);
    expect((await accountStorage.list()).map((account) => account.login)).toEqual(['new-first']);
  });

  it('清理失败时停止读取并允许下一次重新认证', async () => {
    const { clear, login, current } = setupCookieJar();
    const account = savedAccount('stored-with-unknown-cookie');
    await accountStorage.save(account);
    clear.mockRejectedValueOnce(new Error('fictional native failure'));
    const query = jest.fn(async () => current());
    await expect(withAccount(account.id, query)).rejects.toMatchObject({ code: 'NETWORK' });
    expect(login).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
    await expect(withAccount(account.id, query)).resolves.toBe(account.login);
  });

  it('编辑时平台登录失败，旧记录不会继续使用这次登录写入的 Cookie', async () => {
    const { login, current } = setupCookieJar();
    const original = savedAccount('original-before-failed-edit');
    await accountStorage.save(original);
    await expect(withAccount(original.id, async () => current())).resolves.toBe(original.login);
    const authenticate = login.getMockImplementation()!;
    login.mockImplementationOnce(async (accountId, password) => {
      await authenticate(accountId, password);
      throw new ProviderError('NETWORK', 'fictional verified login failure');
    });
    const persist = jest.fn();
    await expect(
      authenticateAccount(
        {
          id: original.id,
          providerId: original.providerId,
          label: original.label,
          login: 'failed-login',
          password: 'fictional-password',
        },
        persist,
      ),
    ).rejects.toMatchObject({ code: 'NETWORK' });
    expect(persist).not.toHaveBeenCalled();
    expect(current()).toBe('failed-login');
    await expect(withAccount(original.id, async () => current())).resolves.toBe(original.login);
  });

  it('答题卡冷缓存时直接在正确的共享会话中读取图片', async () => {
    const { provider, current } = setupCookieJar();
    const account = savedAccount('cold-sheets');
    await accountStorage.save(account);
    const getExamResult = jest.spyOn(provider, 'getExamResult').mockImplementation(async () => {
      expect(current()).toBe(account.login);
      return { examId: 'exam', examName: '虚构考试', subjects: [] };
    });
    const getAnswerSheets = jest.spyOn(provider, 'getAnswerSheets').mockImplementation(async () => {
      expect(current()).toBe(account.login);
      return [
        { subject: '语文', url: 'https://example.invalid/fictional.png', watermarked: false },
      ];
    });
    const client = new QueryClient();
    try {
      await expect(
        client.fetchQuery(
          answerSheetsQueryOptions(client, account.id, account.revision, 'exam', 'subject'),
        ),
      ).resolves.toEqual([
        { subject: '语文', url: 'https://example.invalid/fictional.png', watermarked: false },
      ]);
      expect(getExamResult).not.toHaveBeenCalled();
      expect(getAnswerSheets).toHaveBeenCalledTimes(1);
    } finally {
      client.clear();
    }
  });
});
