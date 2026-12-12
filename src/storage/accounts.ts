import * as Crypto from 'expo-crypto';
import { z } from 'zod';
import { ProviderError, type LocalAccount } from '@/src/domain/models';
import { legacyMigrationKey, sessionSchema, sessionStorage } from './session';
import { deleteSecureItem, getSecureItem, setSecureItem } from './secure';

const indexKey = 'magicmirror.accounts.v1';
const activeKey = 'magicmirror.active.v1';
const key = (id: string) => `magicmirror.account.${id}`;
const profileSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  schoolName: z.string().optional(),
  grade: z.string().optional(),
  providerContext: z.record(z.string(), z.string()).optional(),
});
const accountSchema = z.object({
  id: z.string(),
  revision: z.string(),
  label: z.string(),
  providerId: z.string(),
  login: z.string(),
  authMode: z.enum(['password', 'token', 'webview']).optional(),
  loginMethod: z.string().optional(),
  password: z.string().optional(),
  session: sessionSchema.optional(),
  selectedProfile: profileSchema.optional(),
  academicYear: z.string().optional(),
});
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation, operation);
  queue = result.catch(() => undefined);
  return result;
}
async function ids(): Promise<string[]> {
  const value = await getSecureItem(indexKey);
  if (!value) return [];
  try {
    const result = z.array(z.string()).safeParse(JSON.parse(value));
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}
async function loadRecord(id: string): Promise<LocalAccount | null> {
  const value = await getSecureItem(key(id));
  if (!value) return null;
  try {
    const result = accountSchema.safeParse(JSON.parse(value));
    return result.success && result.data.id === id ? result.data : null;
  } catch {
    return null;
  }
}
function loadIndexed(id: string, index: readonly string[]) {
  return index.includes(id) ? loadRecord(id) : Promise.resolve(null);
}

async function load(id: string) {
  return loadIndexed(id, await ids());
}

async function save(account: LocalAccount, index: readonly string[]) {
  const stored = JSON.stringify(accountSchema.parse(account));
  const adding = !index.includes(account.id);
  try {
    await setSecureItem(key(account.id), stored);
    if (adding) await setSecureItem(indexKey, JSON.stringify([...index, account.id]));
  } catch (error) {
    // An unsuccessful creation must not leave usable credentials. If cleanup
    // also fails, loadIndexed still rejects the record without its index entry.
    if (adding) await deleteSecureItem(key(account.id)).catch(() => undefined);
    throw error;
  }
}

async function listRecords(index: readonly string[]) {
  return (await Promise.all(index.map(loadRecord))).filter(
    (account): account is LocalAccount => account !== null,
  );
}

async function list() {
  return listRecords(await ids());
}

async function requireNoOtherProviderAccount(providerId: string, index?: readonly string[]) {
  if (
    (await listRecords(index ?? (await ids()))).some((account) => account.providerId === providerId)
  )
    throw new ProviderError('RESTRICTED', '该平台只能新增一个本地账号，请编辑现有账号');
}

export const accountStorage = {
  load,
  list,
  requireNoOtherProviderAccount,
  save(account: LocalAccount, exclusiveProvider = false) {
    return serialize(async () => {
      const index = await ids();
      if (
        exclusiveProvider &&
        (await loadIndexed(account.id, index))?.providerId !== account.providerId
      )
        await requireNoOtherProviderAccount(account.providerId, index);
      await save(account, index);
    });
  },
  setAcademicYear(id: string, revision: string, academicYear: string) {
    return serialize(async () => {
      const index = await ids();
      const current = await loadIndexed(id, index);
      if (!current || current.revision !== revision) return false;
      await save({ ...current, academicYear }, index);
      return true;
    });
  },
  saveAuthenticated(
    account: LocalAccount,
    previous: LocalAccount | null,
    active: () => boolean,
    exclusiveProvider = false,
  ) {
    return serialize(async () => {
      const index = await ids();
      const current = await loadIndexed(account.id, index);
      if (
        !active() ||
        (previous
          ? !current ||
            current.revision !== previous.revision ||
            current.session?.accessToken !== previous.session?.accessToken ||
            current.academicYear !== previous.academicYear
          : current !== null)
      )
        return false;
      if (exclusiveProvider && current?.providerId !== account.providerId)
        await requireNoOtherProviderAccount(account.providerId, index);
      if (!active()) return false;
      await save(account, index);
      return true;
    });
  },
  updateSession(
    id: string,
    revision: string,
    session: LocalAccount['session'],
    expectedToken?: string,
  ) {
    return serialize(async () => {
      const index = await ids();
      const current = await loadIndexed(id, index);
      if (!current || current.revision !== revision) return false;
      if (expectedToken !== undefined && current.session?.accessToken !== expectedToken)
        return false;
      await save({ ...current, session }, index);
      return true;
    });
  },
  selectProfile(
    id: string,
    revision: string,
    expectedToken: string,
    session: NonNullable<LocalAccount['session']>,
    selectedProfile: NonNullable<LocalAccount['selectedProfile']>,
  ) {
    return serialize(async () => {
      const index = await ids();
      const current = await loadIndexed(id, index);
      if (
        !current ||
        current.revision !== revision ||
        current.session?.accessToken !== expectedToken
      )
        return false;
      await save({ ...current, revision: Crypto.randomUUID(), session, selectedProfile }, index);
      return true;
    });
  },
  remove(id: string) {
    return serialize(async () => {
      await deleteSecureItem(key(id));
      const index = await ids();
      if (index.includes(id))
        await setSecureItem(indexKey, JSON.stringify(index.filter((value) => value !== id)));
      if ((await getSecureItem(activeKey)) === id) await deleteSecureItem(activeKey);
    });
  },
  getActive: () => getSecureItem(activeKey),
  clear(providerIds: string[]) {
    return serialize(async () => {
      // Clear legacy sessions too, so a restart cannot migrate deleted accounts back.
      await sessionStorage.clear(providerIds);
      for (const id of await ids()) await deleteSecureItem(key(id));
      await deleteSecureItem(indexKey);
      await deleteSecureItem(activeKey);
      await deleteSecureItem(legacyMigrationKey);
    });
  },
  setActive: (id: string, active?: () => boolean) =>
    serialize(async () => {
      if (!active || active()) await setSecureItem(activeKey, id);
    }),
  migrate(providerIds: string[]) {
    return serialize(async () => {
      // 只有全部平台迁移并清理成功才跳过后续扫描。注册平台变化时重新检查。
      const version = JSON.stringify([...providerIds].sort());
      if ((await getSecureItem(legacyMigrationKey).catch(() => null)) === version) return;
      let existing: LocalAccount[] | undefined;
      for (const providerId of providerIds) {
        const session = await sessionStorage.load(providerId);
        if (!session) continue;
        existing ??= await list();
        if (
          !existing.some(
            (account) => account.providerId === providerId && account.login === session.accountId,
          )
        ) {
          const account: LocalAccount = {
            id: Crypto.randomUUID(),
            revision: Crypto.randomUUID(),
            label: session.accountId,
            login: session.accountId,
            providerId,
            session,
          };
          await save(account, await ids());
          existing.push(account);
        }
        // Only remove the old entry after the new account has been saved.
        await sessionStorage.remove(providerId);
      }
      // 标记仅用于加速启动，写入失败时下次重新扫描即可。
      await setSecureItem(legacyMigrationKey, version).catch(() => undefined);
    });
  },
};
