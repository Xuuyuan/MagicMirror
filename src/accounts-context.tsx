import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ProviderError, type LocalAccount } from '@/src/domain/models';
import { accountStorage } from '@/src/storage/accounts';
import { providerRegistry } from '@/src/providers/registry';
import {
  invalidateAccountQueries,
  removeSavedAccount,
  selectAccountProfile,
  type PersistAuthenticatedAccount,
} from '@/src/services/accounts';
export type AccountSummary = Pick<
  LocalAccount,
  'id' | 'revision' | 'label' | 'providerId' | 'login' | 'selectedProfile' | 'academicYear'
>;
interface Value {
  accounts: AccountSummary[];
  active?: AccountSummary;
  loading: boolean;
  error?: string;
  reload: () => Promise<void>;
  switchAccount: (id: string, isActive?: () => boolean) => Promise<void>;
  selectProfile: (accountId: string, profileId: string) => Promise<void>;
  saveAccount: PersistAuthenticatedAccount;
  removeAccount: (id: string) => Promise<void>;
}
const Context = createContext<Value | null>(null);
export function AccountsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const reload = useCallback(async () => {
    try {
      const values = await accountStorage.list();
      const stored = await accountStorage.getActive();
      const selected = values.find((account) => account.id === stored)?.id ?? values[0]?.id;
      if (selected && selected !== stored) await accountStorage.setActive(selected);
      setAccounts(
        values.map(({ id, revision, label, providerId, login, selectedProfile, academicYear }) => ({
          id,
          revision,
          label,
          providerId,
          login,
          selectedProfile,
          academicYear,
        })),
      );
      setActiveId(selected);
      setError(undefined);
    } catch {
      setError('无法读取本地账号，请重试。原有数据未清除。');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void accountStorage
      .migrate(providerRegistry.list().map((provider) => provider.metadata.id))
      .then(reload)
      .catch(() => {
        setError('旧账号迁移失败，请重试。原有数据未清除。');
        setLoading(false);
      });
  }, [reload]);
  async function switchAccount(id: string, isActive = () => true) {
    if (!(await accountStorage.load(id))) throw new Error('账号已删除');
    await accountStorage.setActive(id, isActive);
    if (isActive()) setActiveId(id);
  }
  async function selectProfile(accountId: string, profileId: string) {
    await selectAccountProfile(accountId, profileId);
    invalidateAccountQueries(queryClient, accountId);
    await reload();
  }
  const saveAccount: PersistAuthenticatedAccount = async (account, previous, isActive) => {
    const saved = await accountStorage.saveAuthenticated(
      account,
      previous,
      isActive,
      providerRegistry.get(account.providerId)?.metadata.usesSharedCookieSession,
    );
    if (!saved) throw new ProviderError('RESTRICTED', '账号已变更或登录已取消，请重新打开编辑页');
    invalidateAccountQueries(queryClient, account.id);
    if (isActive()) await accountStorage.setActive(account.id, isActive);
    await reload();
  };
  async function removeAccount(id: string) {
    await removeSavedAccount(id);
    invalidateAccountQueries(queryClient, id);
    try {
      const { removeSheetImageCacheForAccount } = await import('./services/sheet-images');
      await removeSheetImageCacheForAccount(id);
    } catch {
      // 临时图片清理失败时，仍更新已经删除账号后的列表。
    }
    await reload();
  }
  return (
    <Context.Provider
      value={{
        accounts,
        active: accounts.find((account) => account.id === activeId),
        loading,
        error,
        reload,
        switchAccount,
        selectProfile,
        saveAccount,
        removeAccount,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useAccounts() {
  const value = useContext(Context);
  if (!value) throw new Error('AccountsProvider is required');
  return value;
}
