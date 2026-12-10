/** @jest-environment jsdom */
import { act, useCallback, useMemo, useState, type ReactNode } from 'react';
import { QuestionScoreGroups } from '../question-score-groups';
import { isWrongQuestion } from '../services/subjects';
import type { QuestionScore } from '../domain/models';

const mockRowRendered = jest.fn();
jest.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
jest.mock('react-native-paper', () => ({
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Button: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
  useTheme: () => {
    mockRowRendered();
    return { colors: {} };
  },
}));

const { createRoot } = jest.requireActual<{
  createRoot: (element: Element) => { render: (element: ReactNode) => void; unmount: () => void };
}>('react-dom/client');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const allQuestions: QuestionScore[] = Array.from({ length: 120 }, (_, index) => ({
  id: `q${index}`,
  label: `虚构第${index}题`,
  kind: index % 2 ? 'objective' : 'subjective',
  score: index % 3 ? 2 : 3,
  maxScore: 3,
  providerContext: { answerImageAvailable: 'true' },
}));

function QuestionScene() {
  const [selection, setSelection] = useState<QuestionScore>();
  const [wrongOnly, setWrongOnly] = useState(false);
  const showImage = useCallback((question: QuestionScore) => setSelection(question), []);
  const questions = useMemo(
    () => (wrongOnly ? allQuestions.filter(isWrongQuestion) : allQuestions),
    [wrongOnly],
  );
  return (
    <>
      <button onClick={() => setWrongOnly(true)}>只看错题</button>
      <QuestionScoreGroups questions={questions} onViewImage={showImage} />
      {selection ? <output>{selection.label}作答预览</output> : null}
    </>
  );
}

it('keeps existing question rows when opening an image and filtering out full scores', async () => {
  mockRowRendered.mockClear();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<QuestionScene />));
    expect(mockRowRendered).toHaveBeenCalledTimes(120);
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[aria-label="查看虚构第1题作答"]')!.click(),
    );
    expect(container.querySelector('output')?.textContent).toBe('虚构第1题作答预览');
    expect(mockRowRendered).toHaveBeenCalledTimes(120);
    await act(async () => container.querySelector('button')!.click());
    expect(container.querySelectorAll('[aria-label]')).toHaveLength(80);
    expect(mockRowRendered).toHaveBeenCalledTimes(120);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
