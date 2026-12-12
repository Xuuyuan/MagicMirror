import { throwIfAborted } from './http';

/** 同一身份下只合并尚未完成的读取。最后一个调用方退出才取消底层请求。 */
export function createSharedRead<T>() {
  type Read = { controller: AbortController; promise: Promise<T>; readers: number };
  const pending = new Map<string, Read>();

  function cancel(key: string) {
    const task = pending.get(key);
    pending.delete(key);
    task?.controller.abort();
  }

  async function run(
    key: string,
    signal: AbortSignal | undefined,
    load: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    throwIfAborted(signal);
    let task = pending.get(key);
    if (!task) {
      const controller = new AbortController();
      const promise = load(controller.signal).finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key);
      });
      task = { controller, promise, readers: 0 };
      pending.set(key, task);
    }
    const read = task;
    read.readers++;
    const upstream = read.controller.signal;
    return new Promise<T>((resolve, reject) => {
      const detach = () => {
        upstream.removeEventListener('abort', abort);
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        detach();
        if (--read.readers === 0 && pending.get(key) === read) cancel(key);
        const error = new Error('请求已取消');
        error.name = 'AbortError';
        reject(error);
      };
      upstream.addEventListener('abort', abort, { once: true });
      signal?.addEventListener('abort', abort, { once: true });
      read.promise.then(resolve, reject).finally(detach);
      if (signal?.aborted || upstream.aborted) abort();
    });
  }

  return { run, cancel };
}
