import { QueryClient } from '@tanstack/react-query';
import {
  confirmAccountSession,
  renewHaofenshuH5Session,
  selectAccountProfile,
  withAccount,
} from '../services/accounts';
import { answerSheetsQueryOptions, examResultQueryOptions } from '../services/queries';
import { accountStorage } from '../storage/accounts';
import { providerRegistry } from '../providers/registry';
import { ProviderError, type AuthSession, type LocalAccount } from '../domain/models';
import type { ScoreProvider } from '../providers/types';

jest.mock('expo-crypto', () => ({ randomUUID: () => 'new-revision' }));
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    setItemAsync: async (key: string, value: string) => {
      values.set(key, value);
    },
    getItemAsync: async (key: string) => values.get(key) ?? null,
    deleteItemAsync: async (key: string) => {
      values.delete(key);
    },
  };
});
const session: AuthSession = {
  providerId: 'fictional',
  accountId: 'parent',
  accessToken: 'old',
  providerContext: { student: 'b' },
  expiresAt: 0,
};
const account: LocalAccount = {
  id: 'account',
  revision: 'r1',
  label: '虚构',
  login: 'parent',
  providerId: 'fictional',
  session,
  selectedProfile: { id: 'b', displayName: '虚构学生乙' },
};
let provider: ScoreProvider;
beforeEach(async () => {
  provider = {
    metadata: { id: 'fictional', name: '虚构', description: '' },
    capabilities: { profile: true, exams: true, results: true, ranking: false },
    authenticate: jest.fn(),
    getProfile: jest.fn(),
    getExamList: jest.fn(),
    getExamResult: jest.fn(),
    logout: jest.fn(),
    refreshSession: jest.fn(async () => ({
      ...session,
      accessToken: 'renewed',
      expiresAt: Date.now() + 60000,
      providerContext: { student: 'a' },
    })),
    getProfiles: jest.fn(async (value) => [
      { id: value.providerContext!.student, displayName: '虚构学生', selected: true },
    ]),
    selectProfile: jest.fn(async (value, id) => ({ ...value, providerContext: { student: id } })),
  };
  jest.spyOn(providerRegistry, 'get').mockReturnValue(provider);
  await accountStorage.save(account);
});
afterEach(() => jest.restoreAllMocks());

it('refresh returning the default student restores and verifies the saved student before querying', async () => {
  await expect(
    withAccount(account.id, async (_provider, value) => value.providerContext!.student),
  ).resolves.toBe('b');
  expect(provider.selectProfile).toHaveBeenCalledTimes(1);
  expect((await accountStorage.load(account.id))?.selectedProfile?.id).toBe('b');
});
it('stops queries when selecting the saved student cannot be confirmed', async () => {
  jest.mocked(provider.selectProfile!).mockImplementation(async (value) => value);
  const operation = jest.fn();
  await expect(withAccount(account.id, operation)).rejects.toMatchObject({ code: 'RESTRICTED' });
  expect(operation).not.toHaveBeenCalled();
  expect((await accountStorage.load(account.id))?.session?.accessToken).toBe('old');
});
it('confirms the saved student through the active profile when only one binding remains', async () => {
  const selected = { id: 'b', displayName: '虚构学生乙' };
  jest.mocked(provider.getProfiles!).mockResolvedValue([selected]);
  jest.mocked(provider.getProfile).mockResolvedValue(selected);

  await expect(confirmAccountSession(account, session)).resolves.toBe(session);
  expect(provider.getProfile).toHaveBeenCalledWith(session);
  expect(provider.selectProfile).not.toHaveBeenCalled();
});
it('rejects a different parent even when the provider matches', async () => {
  await expect(
    confirmAccountSession(account, { ...session, accountId: 'other-parent' }),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
  expect(provider.selectProfile).not.toHaveBeenCalled();
});
it('does not overwrite a newer token saved while refresh is running', async () => {
  jest.mocked(provider.refreshSession!).mockImplementation(async () => {
    await accountStorage.updateSession(account.id, account.revision, {
      ...session,
      accessToken: 'newest',
    });
    return { ...session, accessToken: 'late' };
  });
  await expect(withAccount(account.id, jest.fn())).rejects.toMatchObject({
    code: 'SESSION_EXPIRED',
  });
  expect((await accountStorage.load(account.id))?.session?.accessToken).toBe('newest');
});
it('coalesces concurrent recovery and restores the student once', async () => {
  await Promise.all([
    withAccount(account.id, async () => []),
    withAccount(account.id, async () => []),
  ]);
  expect(provider.refreshSession).toHaveBeenCalledTimes(1);
  expect(provider.selectProfile).toHaveBeenCalledTimes(1);
});

it('H5 renewal rejects a different student and saves a matching session under a new revision', async () => {
  provider.getOfficialH5LoginEntry = () => ({
    url: 'https://example.invalid',
    userAgentSuffix: '',
  });
  provider.authenticateWithToken = jest.fn(async (token) => ({
    ...session,
    accountId: token,
    accessToken: token,
    expiresAt: undefined,
    providerContext: { studentId: token },
  }));
  await expect(
    renewHaofenshuH5Session(account.id, account.revision, 'a', () => true),
  ).rejects.toMatchObject({ code: 'RESTRICTED' });
  expect(await accountStorage.load(account.id)).toMatchObject(account);
  expect(provider.getExamList).not.toHaveBeenCalled();
  await renewHaofenshuH5Session(account.id, account.revision, 'b', () => true);
  expect(await accountStorage.load(account.id)).toMatchObject({
    revision: 'new-revision',
    selectedProfile: account.selectedProfile,
    session: { accessToken: 'b', accountId: session.accountId },
  });
});

it('does not mutate the remote student for a queued switch after its revision changes', async () => {
  await accountStorage.save({ ...account, session: { ...session, expiresAt: undefined } });
  let finish!: () => void;
  let notify!: () => void;
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const verify = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let remoteStudent = 'b';
  jest.mocked(provider.selectProfile!).mockImplementation(async (value, id) => {
    remoteStudent = id;
    return { ...value, providerContext: { student: id } };
  });
  jest.mocked(provider.getProfiles!).mockImplementationOnce(async () => {
    notify();
    await verify;
    return [{ id: remoteStudent, displayName: '虚构学生', selected: true }];
  });
  const first = selectAccountProfile(account.id, 'a');
  await started;
  const second = expect(selectAccountProfile(account.id, 'c')).rejects.toMatchObject({
    code: 'RESTRICTED',
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(remoteStudent).toBe('a');
  finish();
  await Promise.all([first, second]);
  expect(provider.selectProfile).toHaveBeenCalledTimes(1);
  expect((await accountStorage.load(account.id))?.selectedProfile?.id).toBe(remoteStudent);
});

it('rejects result and resource requests created for a previous account revision', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  provider.getAnswerSheets = jest.fn(async () => []);
  jest.mocked(provider.getExamResult).mockResolvedValue({
    examId: 'fictional-exam',
    examName: '虚构考试',
    subjects: [],
  });
  const result = examResultQueryOptions(account.id, account.revision, 'fictional-exam');
  const sheets = answerSheetsQueryOptions(
    client,
    account.id,
    account.revision,
    'fictional-exam',
    'fictional-paper',
  );
  await accountStorage.save({
    ...account,
    revision: 'r2',
    session: { ...session, accessToken: 'new-revision-token', expiresAt: undefined },
  });

  try {
    await expect(client.fetchQuery(result)).rejects.toMatchObject({ code: 'RESTRICTED' });
    await expect(client.fetchQuery(sheets)).rejects.toMatchObject({ code: 'RESTRICTED' });
    expect(provider.getExamResult).not.toHaveBeenCalled();
    expect(provider.getAnswerSheets).not.toHaveBeenCalled();
    expect(client.getQueryData(result.queryKey)).toBeUndefined();
    expect(client.getQueryData(sheets.queryKey)).toBeUndefined();
  } finally {
    client.clear();
  }
});

it('reuses the renewed session when another request wins the expiry write', async () => {
  await accountStorage.save({ ...account, session: { ...session, expiresAt: undefined } });
  let expiryWriteStarted!: () => void;
  let releaseExpiryWrite!: () => void;
  const started = new Promise<void>((resolve) => {
    expiryWriteStarted = resolve;
  });
  const blocked = new Promise<void>((resolve) => {
    releaseExpiryWrite = resolve;
  });
  const updateSession = accountStorage.updateSession;
  jest.spyOn(accountStorage, 'updateSession').mockImplementationOnce(async (...args) => {
    expiryWriteStarted();
    await blocked;
    return updateSession(...args);
  });
  const read = jest.fn(async (_provider: ScoreProvider, value: AuthSession) => {
    if (value.accessToken === 'old') throw new ProviderError('SESSION_EXPIRED', 'expired');
    return value.accessToken;
  });
  const pending = withAccount(account.id, read);
  await started;
  try {
    await expect(withAccount(account.id, read)).resolves.toBe('renewed');
  } finally {
    releaseExpiryWrite();
  }
  await expect(pending).resolves.toBe('renewed');
  expect(provider.refreshSession).toHaveBeenCalledTimes(1);
});

it('does not replay a remote student mutation after an expired response', async () => {
  await accountStorage.save({ ...account, session: { ...session, expiresAt: undefined } });
  jest
    .mocked(provider.selectProfile!)
    .mockRejectedValue(new ProviderError('SESSION_EXPIRED', 'uncertain selection'));
  await expect(selectAccountProfile(account.id, 'a')).rejects.toThrow('uncertain selection');
  expect(provider.selectProfile).toHaveBeenCalledTimes(1);
  expect(provider.refreshSession).not.toHaveBeenCalled();
  expect((await accountStorage.load(account.id))?.session?.expiresAt).toBe(0);
});
it('keeps a newly edited account when recovery finishes late', async () => {
  jest.mocked(provider.refreshSession!).mockImplementation(async () => {
    await accountStorage.save({
      ...account,
      revision: 'edited',
      session: { ...session, accessToken: 'edited' },
    });
    return session;
  });
  await expect(withAccount(account.id, jest.fn())).rejects.toMatchObject({
    code: 'SESSION_EXPIRED',
  });
  expect((await accountStorage.load(account.id))?.revision).toBe('edited');
});

it('requires official web login instead of replaying a saved password for web sessions', async () => {
  await accountStorage.save({ ...account, authMode: 'webview', password: 'saved-password' });
  jest
    .mocked(provider.refreshSession!)
    .mockRejectedValue(new ProviderError('SESSION_EXPIRED', 'expired'));
  const authenticate = jest.mocked(provider.authenticate);
  await expect(withAccount(account.id, jest.fn())).rejects.toMatchObject({
    code: 'SESSION_EXPIRED',
  });
  expect(authenticate).not.toHaveBeenCalled();
});

it('treats a legacy account without auth mode as web login when its provider requires it', async () => {
  Object.defineProperty(provider, 'webLogin', {
    value: {
      url: 'https://official.test/',
      allowedOrigins: ['https://official.test'],
      script: () => '',
      authenticate: jest.fn(),
    },
  });
  await accountStorage.save({ ...account, password: 'saved-password', authMode: undefined });
  jest
    .mocked(provider.refreshSession!)
    .mockRejectedValue(new ProviderError('SESSION_EXPIRED', 'expired'));
  await expect(withAccount(account.id, jest.fn())).rejects.toMatchObject({
    code: 'SESSION_EXPIRED',
  });
  expect(provider.authenticate).not.toHaveBeenCalled();
});
