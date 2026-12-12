import { QueryCache } from '@tanstack/react-query';
import { ProviderError } from '@/src/domain/models';
import { isLoginRequiredError } from './errors';

export function createAccountQueryCache() {
  return new QueryCache({
    onError(error, query) {
      const [scope, , , kind] = query.queryKey;
      if (scope !== 'account') return;
      if (kind !== 'result' && kind !== 'subject' && kind !== 'question-images') return;
      if (
        isLoginRequiredError(error) ||
        (error instanceof ProviderError && error.code === 'RESTRICTED')
      ) {
        // Keep the error and active observers, but never reuse denied data on a later outage.
        query.setState({ data: undefined, dataUpdatedAt: 0 });
      }
    },
  });
}
