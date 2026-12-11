import { act } from 'react';
import type { QueryClient } from '@tanstack/react-query';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// React Query batches observer updates into the next task.
export async function settle(trigger?: () => void) {
  await act(async () => {
    trigger?.();
    await new Promise<void>((done) => setTimeout(done, 0));
  });
}

export async function cleanupQueryPage(
  root: { unmount: () => void },
  client: QueryClient,
  container: HTMLElement,
) {
  try {
    await act(async () => root.unmount());
  } finally {
    client.clear();
    container.remove();
  }
}
