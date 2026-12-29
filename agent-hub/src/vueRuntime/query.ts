// TanStack Query observer bindings for components rendered by the Vue port.
import { h } from 'vue'
import {
  InfiniteQueryObserver,
  MutationObserver,
  QueriesObserver,
  QueryClient,
  QueryObserver,
  notifyManager,
  shouldThrowError,
  type DataTag,
  type DefaultError,
  type DefaultedInfiniteQueryObserverOptions,
  type InfiniteData,
  type InfiniteQueryObserverOptions,
  type InfiniteQueryObserverResult,
  type MutateOptions,
  type MutationObserverOptions,
  type MutationObserverResult,
  type QueryKey,
  type QueryObserverOptions,
  type QueryObserverResult,
} from '@tanstack/query-core'
import { useOwnedResource } from './hooks'
import {
  component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from './index.ts'

export * from '@tanstack/query-core'

export const QueryClientContext = createContext<QueryClient | undefined>(undefined)

export const QueryClientProvider = component(function QueryClientProvider({
  client,
  children,
}: {
  client: QueryClient
  children?: ReactNode
}) {
  useEffect(() => {
    client.mount()
    return () => client.unmount()
  }, [client])
  return h(QueryClientContext.Provider, { value: client }, () => children)
})

export function useQueryClient(override?: QueryClient): QueryClient {
  const providedClient = useContext(QueryClientContext)
  const client = override ?? providedClient
  if (!client) throw new Error('No QueryClient set. Wrap the view in QueryClientProvider.')
  return client
}

export type UseQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> = QueryObserverOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey> & {
  subscribed?: boolean
}
export type UseQueryResult<TData = unknown, TError = DefaultError> = QueryObserverResult<TData, TError>
export type UseInfiniteQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
> = InfiniteQueryObserverOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam> & {
  subscribed?: boolean
}
export type UseInfiniteQueryResult<TData = unknown, TError = DefaultError> = InfiniteQueryObserverResult<
  TData,
  TError
>

function useObserverSnapshot<Result>(
  observer: { subscribe(listener: (result: Result) => void): () => void; getCurrentResult(): Result },
  subscribed = true,
): Result {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!subscribed) return () => {}
      return observer.subscribe(notifyManager.batchCalls(changed))
    },
    [observer, subscribed],
  )
  return useSyncExternalStore(subscribe, () => observer.getCurrentResult())
}

export function useQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
  override?: QueryClient,
): UseQueryResult<TData, TError> {
  const client = useQueryClient(override)
  const defaulted = client.defaultQueryOptions(options)
  defaulted._optimisticResults = options.subscribed === false ? undefined : 'optimistic'
  const observer = useOwnedResource(client, () => new QueryObserver(client, defaulted))
  const result = observer.getOptimisticResult(defaulted)
  useObserverSnapshot(observer, options.subscribed)
  useEffect(() => observer.setOptions(defaulted))
  if (
    result.isError &&
    !result.isFetching &&
    shouldThrowError(defaulted.throwOnError, [result.error, observer.getCurrentQuery()])
  ) {
    throw result.error
  }
  return result
}

export function useInfiniteQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options: UseInfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>,
  override?: QueryClient,
): UseInfiniteQueryResult<TData, TError> {
  const client = useQueryClient(override)
  const defaulted = client.defaultQueryOptions({
    ...options,
    _type: 'infinite',
  }) as DefaultedInfiniteQueryObserverOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>
  defaulted._optimisticResults = options.subscribed === false ? undefined : 'optimistic'
  const observer = useOwnedResource(client, () => new InfiniteQueryObserver(client, defaulted))
  const result = observer.getOptimisticResult(defaulted)
  useObserverSnapshot(observer, options.subscribed)
  useEffect(() => observer.setOptions(defaulted))
  if (
    result.isError &&
    !result.isFetching &&
    shouldThrowError(defaulted.throwOnError, [result.error, observer.getCurrentQuery()])
  ) {
    throw result.error
  }
  return result
}

export type UseMutationOptions<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TContext = unknown,
> = MutationObserverOptions<TData, TError, TVariables, TContext>

type WithoutMutate<Result> = Result extends unknown ? Omit<Result, 'mutate'> : never

export type UseMutationResult<
  TData = unknown,
  TError = DefaultError,
  TVariables = unknown,
  TContext = unknown,
> = WithoutMutate<MutationObserverResult<TData, TError, TVariables, TContext>> & {
  mutate: (variables: TVariables, options?: MutateOptions<TData, TError, TVariables, TContext>) => void
  mutateAsync: MutationObserverResult<TData, TError, TVariables, TContext>['mutate']
}

export function useMutation<TData = unknown, TError = DefaultError, TVariables = void, TContext = unknown>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
  override?: QueryClient,
): UseMutationResult<TData, TError, TVariables, TContext> {
  const client = useQueryClient(override)
  const observer = useOwnedResource(client, () => new MutationObserver(client, options))
  const result = useObserverSnapshot(observer)
  useEffect(() => observer.setOptions(options))
  const mutate = useCallback<UseMutationResult<TData, TError, TVariables, TContext>['mutate']>(
    (variables, callbacks) => {
      void observer.mutate(variables, callbacks).catch(() => {})
    },
    [observer],
  )
  if (result.error && shouldThrowError(observer.options.throwOnError, [result.error])) {
    throw result.error
  }
  return { ...result, mutate, mutateAsync: result.mutate }
}

export function useQueries<
  TQueryFnData,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
  TCombined = UseQueryResult<TData, TError>[],
>(
  options: {
    queries: readonly UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>[]
    combine?: (results: UseQueryResult<TData, TError>[]) => TCombined
    subscribed?: boolean
  },
  override?: QueryClient,
): TCombined {
  const client = useQueryClient(override)
  // The core observer stores heterogeneous options. Keep the public homogeneous-array
  // inference used by the member lists while permitting the core to erase those types.
  const queries: ConstructorParameters<typeof QueriesObserver>[1] = options.queries.map((query) => {
    const defaulted = client.defaultQueryOptions(query)
    defaulted._optimisticResults = options.subscribed === false ? undefined : 'optimistic'
    return defaulted
  })
  const combine = options.combine as ((results: QueryObserverResult[]) => TCombined) | undefined
  const observer = useOwnedResource(client, () => new QueriesObserver<TCombined>(client, queries, { combine }))
  const [results, combineResults] = observer.getOptimisticResult(queries, combine)
  useObserverSnapshot(observer, options.subscribed)
  useEffect(() => observer.setQueries(queries, { combine }))
  results.forEach((result, index) => {
    const query = observer.getQueries()[index]
    const option = queries[index]
    if (
      result.isError &&
      !result.isFetching &&
      query &&
      shouldThrowError(option?.throwOnError, [result.error, query])
    ) {
      throw result.error
    }
  })
  return combineResults(results)
}

export function queryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
): UseQueryOptions<TQueryFnData, TError, TData, TQueryKey> & {
  queryKey: DataTag<TQueryKey, TQueryFnData, TError>
} {
  return options as typeof options & { queryKey: DataTag<TQueryKey, TQueryFnData, TError> }
}
