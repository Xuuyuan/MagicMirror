import * as Crypto from 'expo-crypto';
import { ProviderError, type AuthSession, type LocalAccount } from '@/src/domain/models';
import { providerRegistry } from '@/src/providers/registry';
import { accountStorage } from '@/src/storage/accounts';
import { throwIfAborted } from '@/src/services/http';
import { clearPlatformCookies } from './platform-cookies';
const recovery = new Map<string, Promise<AuthSession>>();
const profileQueues = new Map<string, Promise<unknown>>();
let sharedCookieQueue: Promise<unknown> = Promise.resolve();
let sharedCookieOwner: Pick<LocalAccount, 'id' | 'revision'> | undefined;

async function withProfileChange<T>(account: LocalAccount, operation: () => Promise<T>) {
  if (!providerFor(account).selectProfile) return operation();
  const key = JSON.stringify([account.providerId, account.session?.accountId ?? account.login]);
  const result = (profileQueues.get(key) ?? Promise.resolve()).then(operation, operation);
  profileQueues.set(key, result);
  try {
    return await result;
  } finally {
    if (profileQueues.get(key) === result) profileQueues.delete(key);
  }
}

function withCookieSession<T>(
  provider: ReturnType<typeof providerFor>,
  operation: () => Promise<T>,
) {
  if (!provider.metadata.usesSharedCookieSession) return operation();
  const result = sharedCookieQueue.then(operation, operation);
  sharedCookieQueue = result.catch(() => undefined);
  return result;
}

function ownsCookieSession(account: LocalAccount) {
  return sharedCookieOwner?.id === account.id && sharedCookieOwner.revision === account.revision;
}

async function authenticatePassword(
  provider: NonNullable<ReturnType<typeof providerRegistry.get>>,
  login: string,
  password: string,
  method?: string,
  signal?: AbortSignal,
) {
  if (provider.metadata.usesSharedCookieSession) {
    sharedCookieOwner = undefined;
    try {
      await clearPlatformCookies(true);
    } catch {
      throw new ProviderError('NETWORK', '无法准备系统登录会话，请重试');
    }
  }
  throwIfAborted(signal);
  if (method === undefined) return provider.authenticate(login, password);
  if (
    !provider.authenticateWithMethod ||
    !provider.passwordLoginMethods?.some((item) => item.id === method)
  ) {
    throw new ProviderError('UNSUPPORTED', '该平台不支持所选登录方式，请编辑账号');
  }
  return provider.authenticateWithMethod(login, password, method);
}
export function invalidateAccountQueries(
  queryClient: { removeQueries: (filters: { queryKey: string[] }) => unknown },
  accountId: string,
): void {
  queryClient.removeQueries({ queryKey: ['account', accountId] });
}
function loginRequired(
  account: LocalAccount,
  provider: NonNullable<ReturnType<typeof providerRegistry.get>> = providerFor(account),
): ProviderError {
  if (account.authMode === 'webview' || (!account.authMode && provider.webLogin))
    return new ProviderError('SESSION_EXPIRED', '登录已失效，请重新使用官方网页登录并完成验证');
  return account.authMode === 'token' ||
    (!account.password && providerFor(account).authenticateWithToken)
    ? new ProviderError('SESSION_EXPIRED', 'Token 已失效，请编辑账号并输入新的 Token')
    : new ProviderError('INVALID_CREDENTIALS', '登录已失效，未保存可用凭据，请重新登录');
}
function providerFor(account: LocalAccount) {
  const provider = providerRegistry.get(account.providerId);
  if (!provider) throw new ProviderError('UNSUPPORTED', '该账号的平台不可用，请编辑账号');
  return provider;
}
export function assertAccountSessionIdentity(account: LocalAccount, session: AuthSession): void {
  if (
    session.providerId !== account.providerId ||
    (account.session && session.accountId !== account.session.accountId)
  ) {
    throw new ProviderError('RESTRICTED', '登录身份与原账号不一致，请作为新账号添加');
  }
}

async function selectedStudent(provider: ReturnType<typeof providerFor>, session: AuthSession) {
  if (!provider.getProfiles) return provider.getProfile(session);
  const profiles = await provider.getProfiles(session);
  return (
    profiles.find((profile) => profile.selected) ??
    (profiles.length === 1 ? provider.getProfile(session) : undefined)
  );
}

async function confirmSessionAndStudent(
  account: LocalAccount,
  candidate: AuthSession,
  signal?: AbortSignal,
): Promise<{ session: AuthSession; selectedProfile?: LocalAccount['selectedProfile'] }> {
  const provider = providerFor(account);
  assertAccountSessionIdentity(account, candidate);
  if (!account.selectedProfile) return { session: candidate };
  let session = candidate;
  let selectedProfile = await selectedStudent(provider, session);
  throwIfAborted(signal);
  if (selectedProfile?.id !== account.selectedProfile.id) {
    if (!provider.selectProfile)
      throw new ProviderError('RESTRICTED', '当前学生与已保存学生不一致，请重新登录原学生');
    session = await provider.selectProfile(session, account.selectedProfile.id);
    throwIfAborted(signal);
    assertAccountSessionIdentity(account, session);
    selectedProfile = await selectedStudent(provider, session);
    if (selectedProfile?.id !== account.selectedProfile.id) {
      throw new ProviderError('RESTRICTED', '无法确认已选学生，请重新选择学生');
    }
  }
  return { session, selectedProfile };
}

export async function confirmAccountSession(
  account: LocalAccount,
  candidate: AuthSession,
): Promise<AuthSession> {
  return (await confirmSessionAndStudent(account, candidate)).session;
}

export async function renewHaofenshuH5Session(
  id: string,
  revision: string,
  token: string,
  isActive: () => boolean,
): Promise<void> {
  const account = await accountStorage.load(id);
  if (!account?.session || account.revision !== revision || !isActive())
    throw new ProviderError('RESTRICTED', '账号已变更或登录已取消，请重新打开登录页');
  const previous = account.session;
  await withProfileChange(account, async () => {
    const current = await accountStorage.load(id);
    if (
      !isActive() ||
      current?.revision !== revision ||
      current.session?.accessToken !== previous.accessToken
    )
      throw new ProviderError('RESTRICTED', '账号已变更或登录已取消，请重新打开登录页');
    const provider = providerFor(account);
    if (!provider.getOfficialH5LoginEntry || !provider.authenticateWithToken)
      throw new ProviderError('UNSUPPORTED', '该平台不支持官方网页登录会话');
    const candidate = await provider.authenticateWithToken(token);
    const studentId = account.selectedProfile?.id ?? previous.providerContext?.studentId;
    if (
      candidate.providerId !== account.providerId ||
      (studentId
        ? studentId !== candidate.providerContext?.studentId
        : previous.accountId !== candidate.accountId)
    )
      throw new ProviderError('RESTRICTED', '登录学生与原账号不一致，请登录原学生');
    const session = { ...candidate, accountId: previous.accountId };
    await provider.getExamList(session);
    if (
      !(await accountStorage.saveAuthenticated(
        { ...account, revision: Crypto.randomUUID(), session },
        account,
        isActive,
      ))
    )
      throw new ProviderError('RESTRICTED', '账号已变更或登录已取消，请重新打开登录页');
  });
}

async function restore(account: LocalAccount): Promise<AuthSession> {
  const identity = `${account.id}:${account.revision}`;
  const pending = recovery.get(identity);
  if (pending) return pending;
  const promise = withProfileChange(account, async () => {
    const provider = providerFor(account);
    if (provider.selectProfile) {
      const latest = await accountStorage.load(account.id);
      if (!latest || latest.revision !== account.revision)
        throw new ProviderError('SESSION_EXPIRED', '账号配置已变更，请重新加载');
      if (
        isUsableSession(latest.session) &&
        latest.session.accessToken !== account.session?.accessToken &&
        (!provider.metadata.usesSharedCookieSession || ownsCookieSession(latest))
      )
        return latest.session;
      account = latest;
    }
    let session: AuthSession | undefined;
    if (account.session && provider.refreshSession) {
      try {
        session = await provider.refreshSession(account.session);
      } catch (error) {
        if (!(error instanceof ProviderError) || error.code !== 'SESSION_EXPIRED') throw error;
      }
    }
    if (!session) {
      if (
        account.authMode === 'webview' ||
        (!account.authMode && provider.webLogin) ||
        !account.password
      )
        throw loginRequired(account, provider);
      session = await authenticatePassword(
        provider,
        account.login,
        account.password,
        account.loginMethod,
      );
    }
    session = await confirmAccountSession(account, session);
    if (
      !(await accountStorage.updateSession(
        account.id,
        account.revision,
        session,
        account.session?.accessToken,
      ))
    ) {
      throw new ProviderError('SESSION_EXPIRED', '账号配置或会话已变更，请重新加载');
    }
    if (provider.metadata.usesSharedCookieSession)
      sharedCookieOwner = { id: account.id, revision: account.revision };
    return session;
  });
  recovery.set(identity, promise);
  try {
    return await promise;
  } finally {
    recovery.delete(identity);
  }
}
type AccountOperation<T> = (
  provider: ReturnType<typeof providerFor>,
  session: AuthSession,
  signal?: AbortSignal,
) => Promise<T>;

export async function withAccount<T>(
  id: string,
  operation: AccountOperation<T>,
  signal?: AbortSignal,
  expectedRevision?: string,
): Promise<T> {
  throwIfAborted(signal);
  const account = await accountStorage.load(id);
  if (!account) throw new ProviderError('NOT_FOUND', '账号已删除，请选择其他账号');
  if (expectedRevision !== undefined && account.revision !== expectedRevision)
    throw new ProviderError('RESTRICTED', '账号已变更，请重新加载考试列表');
  const provider = providerFor(account);
  return withCookieSession(provider, async () => {
    const current = provider.metadata.usesSharedCookieSession
      ? await accountStorage.load(id)
      : account;
    if (!current || current.revision !== account.revision)
      throw new ProviderError('SESSION_EXPIRED', '账号配置已变更，请重新加载');
    throwIfAborted(signal);
    return runAccountOperation(current, provider, operation, signal);
  });
}

async function runAccountOperation<T>(
  account: LocalAccount,
  provider: ReturnType<typeof providerFor>,
  operation: AccountOperation<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (
    !isUsableSession(account.session) ||
    (provider.metadata.usesSharedCookieSession && !ownsCookieSession(account))
  ) {
    const session = await restore(account);
    throwIfAborted(signal);
    return operation(provider, session, signal);
  }
  try {
    return await operation(provider, account.session, signal);
  } catch (error) {
    throwIfAborted(signal);
    if (!(error instanceof ProviderError) || error.code !== 'SESSION_EXPIRED') throw error;
    const token = account.session.accessToken;
    let latest = await accountStorage.load(account.id);
    if (!latest || latest.revision !== account.revision)
      throw new ProviderError('SESSION_EXPIRED', '账号配置已变更，请重新加载');
    if (
      latest.session?.accessToken === token &&
      !(await accountStorage.updateSession(
        account.id,
        latest.revision,
        { ...latest.session, expiresAt: 0 },
        token,
      ))
    ) {
      latest = await accountStorage.load(account.id);
      if (!latest || latest.revision !== account.revision || latest.session?.accessToken === token)
        throw new ProviderError('SESSION_EXPIRED', '账号配置已变更，请重新加载');
    }
    const recovered =
      isUsableSession(latest.session) && latest.session.accessToken !== token
        ? latest.session
        : await restore(latest);
    throwIfAborted(signal);
    return operation(provider, recovered, signal);
  }
}

function isUsableSession(session: AuthSession | undefined): session is AuthSession {
  return !!session && (session.expiresAt === undefined || session.expiresAt > Date.now());
}
interface AccountLoginInput {
  id?: string;
  expectedRevision?: string;
  label: string;
  providerId: string;
  login: string;
  password?: string;
  token?: string;
  loginMethod?: string;
}

export type PersistAuthenticatedAccount = (
  account: LocalAccount,
  previous: LocalAccount | null,
  isActive: () => boolean,
) => Promise<void>;

export async function authenticateAccount(
  input: AccountLoginInput,
  persist?: PersistAuthenticatedAccount,
  signal?: AbortSignal,
): Promise<LocalAccount> {
  const provider = providerRegistry.get(input.providerId);
  if (!provider) throw new ProviderError('UNSUPPORTED', '请选择可用平台');
  return withCookieSession(provider, async () => {
    throwIfAborted(signal);
    const previous = input.id ? await accountStorage.load(input.id) : null;
    if (input.id && !previous) throw new ProviderError('NOT_FOUND', '账号已删除，请重新添加');
    if (input.expectedRevision !== undefined && input.expectedRevision !== previous?.revision)
      throw new ProviderError('RESTRICTED', '账号已变更，请重新打开编辑页');
    if (provider.metadata.usesSharedCookieSession && previous?.providerId !== input.providerId)
      await accountStorage.requireNoOtherProviderAccount(input.providerId);
    throwIfAborted(signal);
    const account = await createAuthenticatedAccount(input, provider, previous, signal);
    throwIfAborted(signal);
    await persist?.(account, previous, () => !signal?.aborted);
    if (provider.metadata.usesSharedCookieSession)
      sharedCookieOwner = { id: account.id, revision: account.revision };
    return account;
  });
}

async function createAuthenticatedAccount(
  input: AccountLoginInput,
  provider: ReturnType<typeof providerFor>,
  previous: LocalAccount | null,
  signal?: AbortSignal,
): Promise<LocalAccount> {
  const tokenMode = input.token !== undefined;
  const login = input.login.trim();
  const password = tokenMode
    ? undefined
    : input.password ||
      (previous?.providerId === input.providerId && previous.login === login
        ? previous.password
        : undefined);
  let session: AuthSession;
  if (tokenMode) {
    if (!provider.authenticateWithToken)
      throw new ProviderError('UNSUPPORTED', '该平台不支持 Token 登录');
    session = await provider.authenticateWithToken(input.token ?? '');
  } else {
    if (!password) throw new ProviderError('INVALID_CREDENTIALS', '请输入密码以重新登录');
    session = await authenticatePassword(provider, login, password, input.loginMethod, signal);
  }
  throwIfAborted(signal);
  if (session.providerId !== input.providerId)
    throw new ProviderError('UNKNOWN', '平台返回了不匹配的登录状态');
  let selectedProfile: LocalAccount['selectedProfile'];
  if (previous?.providerId === input.providerId && previous.login === login)
    ({ session, selectedProfile } = await confirmSessionAndStudent(previous, session, signal));
  selectedProfile ??= (await provider.getProfiles?.(session))?.find((profile) => profile.selected);
  return {
    id: input.id ?? Crypto.randomUUID(),
    revision: Crypto.randomUUID(),
    label: input.label.trim() || login || session.accountId,
    providerId: input.providerId,
    login: login || session.accountId,
    authMode: tokenMode ? 'token' : 'password',
    loginMethod: tokenMode
      ? undefined
      : (input.loginMethod ?? provider.passwordLoginMethods?.[0]?.id),
    password,
    session,
    selectedProfile,
  };
}

export async function removeSavedAccount(id: string): Promise<void> {
  const account = await accountStorage.load(id);
  const provider = account && providerRegistry.get(account.providerId);
  if (!account || !provider) return accountStorage.remove(id);
  await withCookieSession(provider, async () => {
    const current = provider.metadata.usesSharedCookieSession
      ? await accountStorage.load(id)
      : account;
    if (!current) return;
    if (current.providerId !== provider.metadata.id)
      throw new ProviderError('RESTRICTED', '账号配置已变更，请重新加载');
    try {
      if (provider.metadata.usesSharedCookieSession) {
        const mayOwnCookie =
          sharedCookieOwner?.id === id ||
          (!sharedCookieOwner &&
            !(await accountStorage.list()).some(
              (saved) => saved.providerId === current.providerId && saved.id !== id,
            ));
        if (mayOwnCookie) {
          sharedCookieOwner = undefined;
          await clearPlatformCookies();
        }
      } else if (current.session) {
        await provider.logout(current.session);
      }
    } catch {
      /* Cookie 清理失败不阻断本地账号删除。 */
    }
    await accountStorage.remove(id);
  });
}

export async function selectAccountProfile(accountId: string, profileId: string): Promise<void> {
  const account = await accountStorage.load(accountId);
  if (!account) throw new ProviderError('NOT_FOUND', '账号已删除，请选择其他账号');
  const provider = providerFor(account);
  if (!provider.getProfiles || !provider.selectProfile)
    throw new ProviderError('UNSUPPORTED', '该平台不支持切换学生');
  // Only authentication recovery is replayable. A remote selection may already
  // have succeeded when its response is lost, so never replay the mutation.
  await withAccount(accountId, async (_provider, session) => session, undefined, account.revision);
  return withProfileChange(account, () => updateSelectedProfile(account, profileId));
}

async function updateSelectedProfile(account: LocalAccount, profileId: string): Promise<void> {
  const accountId = account.id;
  const provider = providerFor(account);
  const latest = await accountStorage.load(accountId);
  if (!latest || latest.revision !== account.revision || !isUsableSession(latest.session)) {
    throw new ProviderError('RESTRICTED', '账号配置已变更，请重新加载后切换');
  }
  const current = latest.session;
  try {
    const session = await provider.selectProfile!(current, profileId);
    assertAccountSessionIdentity(latest, session);
    const selected = await selectedStudent(provider, session);
    if (selected?.id !== profileId) throw new ProviderError('NOT_FOUND', '未找到该绑定学生');
    if (
      !(await accountStorage.selectProfile(
        accountId,
        account.revision,
        current.accessToken,
        session,
        selected,
      ))
    ) {
      throw new ProviderError('RESTRICTED', '账号配置已变更，请重新加载后切换');
    }
  } catch (error) {
    // The remote current student can be uncertain after any failed mutation.
    // Stop reads until recovery has confirmed the saved student again.
    await accountStorage.updateSession(
      accountId,
      account.revision,
      { ...current, expiresAt: 0 },
      current.accessToken,
    );
    throw error;
  }
}
