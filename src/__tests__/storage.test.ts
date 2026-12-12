import * as SecureStore from 'expo-secure-store';
import { accountStorage } from '@/src/storage/accounts';
import { legacyMigrationKey, sessionStorage } from '@/src/storage/session';
import type { LocalAccount } from '@/src/domain/models';

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'fictional-uuid') }));
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    setItemAsync: jest.fn(async (key: string, value: string) => values.set(key, value)),
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    deleteItemAsync: jest.fn(async (key: string) => values.delete(key)),
  };
});

it('treats malformed account index and records as empty data', async () => {
  const SecureStore = jest.requireMock('expo-secure-store');
  await SecureStore.setItemAsync('magicmirror.accounts.v1', '{broken-json');
  expect(await accountStorage.list()).toEqual([]);
  await SecureStore.setItemAsync('magicmirror.accounts.v1', JSON.stringify(['fictional-account']));
  await SecureStore.setItemAsync('magicmirror.account.fictional-account', '{broken-json');
  expect(await accountStorage.list()).toEqual([]);
});

it('迁移成功后只读取标记，新增平台时重新扫描旧会话', async () => {
  const getItem = jest.mocked(SecureStore.getItemAsync);
  await accountStorage.save({
    id: 'stored-account',
    revision: 'stored-revision',
    providerId: 'fictional-example',
    label: '虚构账号',
    login: 'fictional',
  });
  getItem.mockClear();

  await accountStorage.migrate(['fictional-one', 'fictional-two']);

  expect(getItem.mock.calls).toEqual([
    [legacyMigrationKey],
    ['magicmirror.session.fictional-one'],
    ['magicmirror.session.fictional-two'],
  ]);
  getItem.mockClear();
  await accountStorage.migrate(['fictional-two', 'fictional-one']);
  expect(getItem.mock.calls).toEqual([[legacyMigrationKey]]);
  await accountStorage.migrate(['fictional-one', 'fictional-two', 'fictional-three']);
  expect(getItem).toHaveBeenCalledWith('magicmirror.session.fictional-three');
});

it('retries legacy cleanup without duplicating the account already migrated', async () => {
  const legacy = { providerId: 'fictional-legacy', accountId: 'fictional', accessToken: 'FAKE' };
  await sessionStorage.save(legacy);
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('fictional failure'));

  await expect(accountStorage.migrate([legacy.providerId])).rejects.toThrow('fictional failure');
  expect(await SecureStore.getItemAsync(legacyMigrationKey)).toBeNull();
  expect(await sessionStorage.load(legacy.providerId)).toEqual(legacy);
  expect(
    (await accountStorage.list()).filter((account) => account.providerId === legacy.providerId),
  ).toHaveLength(1);

  await expect(accountStorage.migrate([legacy.providerId])).resolves.toBeUndefined();
  expect(await SecureStore.getItemAsync(legacyMigrationKey)).toBe(
    JSON.stringify([legacy.providerId]),
  );
  expect(await sessionStorage.load(legacy.providerId)).toBeNull();
  expect(
    (await accountStorage.list()).filter((account) => account.providerId === legacy.providerId),
  ).toHaveLength(1);
});

function fictionalAccount(id: string): LocalAccount {
  return {
    id,
    revision: 'r1',
    providerId: 'fictional',
    login: 'fictional',
    label: '虚构账号',
    password: 'fictional-password',
  };
}

it.each([false, true])(
  'adds no usable account when writing the index fails (cleanup fails: %s)',
  async (cleanupFails) => {
    const account = fictionalAccount('failed-index');
    const setItem = jest.mocked(SecureStore.setItemAsync);
    setItem
      .mockImplementationOnce(setItem.getMockImplementation()!)
      .mockRejectedValueOnce(new Error('fictional index failure'));
    if (cleanupFails)
      jest
        .mocked(SecureStore.deleteItemAsync)
        .mockRejectedValueOnce(new Error('fictional cleanup failure'));

    await expect(accountStorage.save(account)).rejects.toThrow('fictional index failure');
    expect(await accountStorage.load(account.id)).toBeNull();
    expect(await accountStorage.list()).not.toContainEqual(account);
    const key = 'magicmirror.account.failed-index';
    if (cleanupFails) expect(await SecureStore.getItemAsync(key)).not.toBeNull();
    else expect(await SecureStore.getItemAsync(key)).toBeNull();
    await accountStorage.remove(account.id);
    expect(await SecureStore.getItemAsync(key)).toBeNull();
  },
);

it('keeps the original record when an edit write or a credential deletion fails', async () => {
  const account = fictionalAccount('original-credentials');
  await accountStorage.save(account);
  const deleteItem = jest.mocked(SecureStore.deleteItemAsync);
  deleteItem.mockClear();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('fictional edit failure'));
  await expect(
    accountStorage.saveAuthenticated({ ...account, revision: 'r2' }, account, () => true),
  ).rejects.toThrow('fictional edit failure');
  expect(deleteItem).not.toHaveBeenCalled();
  expect(await accountStorage.load(account.id)).toEqual(account);

  deleteItem.mockRejectedValueOnce(new Error('fictional deletion failure'));
  await expect(accountStorage.remove(account.id)).rejects.toThrow('fictional deletion failure');
  expect(await accountStorage.list()).toContainEqual(account);
  expect(await accountStorage.load(account.id)).toEqual(account);

  await accountStorage.remove(account.id);
  expect(await accountStorage.load(account.id)).toBeNull();
});

it('filters an index pointer left behind after credentials were deleted', async () => {
  const account = fictionalAccount('failed-delete-index');
  await accountStorage.save(account);
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('fictional index failure'));
  await expect(accountStorage.remove(account.id)).rejects.toThrow('fictional index failure');
  expect(await accountStorage.load(account.id)).toBeNull();
  expect(await accountStorage.list()).not.toContainEqual(account);
  await accountStorage.remove(account.id);
  expect(await SecureStore.getItemAsync('magicmirror.accounts.v1')).not.toContain(account.id);
});
