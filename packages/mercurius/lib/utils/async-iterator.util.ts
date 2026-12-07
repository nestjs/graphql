/**
 * Filters the events of a subscription the way "mercurius.withFilter()" does:
 * an event is passed on when the filter returns a truthy value, and skipped
 * (after reporting the error) when the filter throws or rejects.
 *
 * "withFilter()" is an async generator, and a generator that is waiting for
 * its next event cannot be closed: "return()" is queued until an event has
 * passed the filter. A subscription the client has left would keep its source
 * (and run the filter for every event) until then, possibly forever. This
 * iterator closes the source as soon as it is closed itself.
 */
export function createAsyncIterator<T = any>(
  source: AsyncIterable<T>,
  filterFn: (payload: T) => unknown,
  onError: (error: unknown) => void,
): AsyncIterableIterator<T> {
  const asyncIterator = source[Symbol.asyncIterator]();
  let isClosed = false;

  return {
    async next() {
      while (!isClosed) {
        const result = await asyncIterator.next();
        if (result.done) {
          return result;
        }
        if (isClosed) {
          break;
        }
        try {
          if (await filterFn(result.value)) {
            return result;
          }
        } catch (err) {
          onError(err);
        }
      }
      return { done: true, value: undefined };
    },
    async return() {
      isClosed = true;
      await asyncIterator.return?.();
      return { done: true, value: undefined };
    },
    async throw(error: unknown) {
      isClosed = true;
      await asyncIterator.return?.();
      throw error;
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}
