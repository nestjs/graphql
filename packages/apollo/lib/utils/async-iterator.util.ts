/* eslint-disable @typescript-eslint/no-floating-promises */
/* eslint-disable @typescript-eslint/prefer-promise-reject-errors */
import { $$asyncIterator } from 'iterall';

export type AsyncIterator<T> = {
  next(value?: any): Promise<IteratorResult<T>>;
  return(): any;
  throw(error: any): any;
  [$$asyncIterator]: any;
};

export const createAsyncIterator = async <T = any>(
  lazyFactory: Promise<AsyncIterator<T>>,
  filterFn: Function,
): Promise<AsyncIterator<T>> => {
  const asyncIterator = await lazyFactory;
  const getNextValue = () => {
    return new Promise<IteratorResult<any>>((resolve, reject) => {
      const inner = () => {
        if (!asyncIterator || typeof asyncIterator.next !== 'function') {
          reject(asyncIterator);
          return;
        }

        asyncIterator
          .next()
          .then((payload) => {
            if (payload.done === true) {
              resolve(payload);
              return;
            }
            // Called inside the chain, so that a filter that throws skips the
            // event just like one that rejects
            Promise.resolve()
              .then(() => filterFn(payload.value))
              .catch(() => false)
              .then((result) => {
                if (result === true) {
                  resolve(payload);
                  return;
                }

                inner();
                return;
              })
              // "inner" is re-entered outside of the promise executor, so a
              // "next" that throws has to be passed on to the consumer here
              .catch(reject);
          })
          .catch(reject);
      };

      inner();
    });
  };

  return {
    next() {
      return getNextValue();
    },
    return() {
      const isAsyncIterator =
        asyncIterator && typeof asyncIterator.return === 'function';

      return isAsyncIterator
        ? asyncIterator.return()
        : Promise.resolve({
            done: true,
            value: asyncIterator,
          });
    },
    throw(error: any) {
      return asyncIterator.throw(error);
    },
    [$$asyncIterator]() {
      return this;
    },
  };
};
