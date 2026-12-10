/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import Claim from '../../app/claim';
import type { AuthSession } from '../domain/models';
import type { ScoreProvider } from '../providers/types';
import { accountQueryKeys } from '../services/queries';

type Root = { render: (element: ReactNode) => void; unmount: () => void };
const { createRoot } = jest.requireActual<{ createRoot: (element: Element) => Root }>(
  'react-dom/client',
);
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mockBack = jest.fn();
const mockIsFocused = jest.fn();
const mockCandidateRead = jest.fn();
const mockClaim = jest.fn();
const mockAccountAccess = jest.fn();
let mockRevision = 'r1';
const mockParams = {
  accountId: 'fictional-account',
  examId: 'fictional-exam',
  examName: '虚构考试',
  studentCodes: '["fictional-code"]',
};
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ isFocused: mockIsFocused }),
}));
jest.mock('../accounts-context', () => ({
  useAccounts: () => ({ accounts: [{ id: mockParams.accountId, revision: mockRevision }] }),
}));
jest.mock('../services/accounts', () => ({
  withAccount: (
    accountId: string,
    operation: (provider: ScoreProvider, session: AuthSession, signal?: AbortSignal) => unknown,
    signal?: AbortSignal,
    revision?: string,
  ) => {
    mockAccountAccess(accountId, revision);
    return operation(
      { getClaimCandidates: mockCandidateRead, claimExam: mockClaim } as unknown as ScoreProvider,
      { accessToken: 'fictional-token' } as AuthSession,
      signal,
    );
  },
}));
jest.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Image: () => null,
}));
jest.mock('react-native-paper', () => ({
  Button: ({
    children,
    disabled,
    onPress,
  }: {
    children: ReactNode;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  RadioButton: {
    Item: ({ label, onPress }: { label: string; onPress: () => void }) => (
      <button onClick={onPress}>{label}</button>
    ),
  },
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
jest.mock('../ui', () => {
  const Box = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  return {
    Screen: Box,
    Body: Box,
    Card: Box,
    Header: () => null,
    ErrorCard: () => null,
    LoadingState: () => null,
    backOrHome: () => mockBack(),
  };
});

function findButton(container: HTMLElement, label: string) {
  return [...container.querySelectorAll('button')].find((button) => button.textContent === label)!;
}

it.each([true, false])(
  'refreshes only the submitted revision and returns when the claim page is focused: %s',
  async (focused) => {
    jest.clearAllMocks();
    mockRevision = 'r1';
    mockIsFocused.mockReturnValue(true);
    mockCandidateRead.mockResolvedValue([{ studentCode: 'fictional-code' }]);
    let finishClaim!: () => void;
    mockClaim.mockReturnValue(
      new Promise<void>((resolve) => {
        finishClaim = resolve;
      }),
    );
    const { accountId, examId } = mockParams;
    const affected = [
      accountQueryKeys.exams(accountId, 'r1'),
      accountQueryKeys.unclaimedExams(accountId, 'r1'),
      accountQueryKeys.result(accountId, 'r1', examId),
    ];
    const unrelated = [
      accountQueryKeys.profiles(accountId, 'r1'),
      accountQueryKeys.exams(accountId, 'r2'),
      accountQueryKeys.exams('fictional-other', 'r1'),
      accountQueryKeys.result(accountId, 'r1', 'another-exam'),
    ];
    const candidateKey = [
      'account',
      accountId,
      'r1',
      'claim-candidates',
      examId,
      ['fictional-code'],
    ];
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 60_000, retry: false } },
    });
    for (const key of [...affected, ...unrelated]) client.setQueryData(key, []);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const render = () =>
      root.render(
        <QueryClientProvider client={client}>
          <Claim />
        </QueryClientProvider>,
      );
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    try {
      await act(async () => render());
      await act(settle);
      await act(async () => findButton(container, '考号：fictional-code').click());
      await act(async () => findButton(container, '确认认领').click());
      expect(mockClaim).toHaveBeenCalledTimes(1);
      expect(mockAccountAccess).toHaveBeenLastCalledWith(accountId, 'r1');
      expect(mockBack).not.toHaveBeenCalled();

      if (!focused) {
        mockRevision = 'r2';
        mockIsFocused.mockReturnValue(false);
        await act(async () => render());
        await act(settle);
      }
      await act(async () => {
        finishClaim();
        await settle();
      });

      for (const key of affected) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      for (const key of [...unrelated, candidateKey])
        expect(client.getQueryState(key)?.isInvalidated).toBe(false);
      expect(mockCandidateRead).toHaveBeenCalledTimes(focused ? 1 : 2);
      expect(mockBack).toHaveBeenCalledTimes(focused ? 1 : 0);
      if (!focused) expect(findButton(container, '确认认领').disabled).toBe(true);
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
    }
  },
);
