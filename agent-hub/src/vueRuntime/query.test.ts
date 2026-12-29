import { Check } from '@lucide/vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createRoot } from './client'
import { h } from './index'
import { QueryClient, QueryClientProvider, useInfiniteQuery, useMutation, useQueries, useQuery } from './query'

const container = document.createElement('div')
const root = createRoot(container)
const clients = new Set<QueryClient>()

function client() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  clients.add(cache)
  return cache
}

afterEach(() => {
  root.unmount()
  for (const cache of clients) cache.clear()
  clients.clear()
})

describe('Vue query bindings', () => {
  it('moves subscriptions to the new account and detaches on logout', async () => {
    const first = client()
    const second = client()
    const key = ['profile']
    first.setQueryData(key, 'Ada')
    second.setQueryData(key, 'Sam')
    function Profile() {
      const result = useQuery({ queryKey: key, queryFn: async () => 'Guest' })
      return h('span', null, h(Check, { className: 'status' }), result.data)
    }
    const show = (cache: QueryClient) => root.render(h(QueryClientProvider, { client: cache }, h(Profile)))
    show(first)
    expect(container.querySelector('svg.status path')).toBeTruthy()
    expect(container.textContent).toBe('Ada')
    show(second)
    await nextTick()
    expect(container.textContent).toBe('Sam')
    expect(first.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(0)
    first.setQueryData(key, 'Previous account')
    second.setQueryData(key, 'Current account')
    await vi.waitFor(() => expect(container.textContent).toBe('Current account'))
    root.unmount()
    expect(second.getQueryCache().find({ queryKey: key })?.getObserversCount()).toBe(0)
  })

  it('refreshes a list after a mutation and preserves paginated results', async () => {
    const cache = client()
    const key = ['items']
    const load = vi.fn(async () => 'Saved')
    cache.setQueryData(key, 'Draft')
    function Editor() {
      const [item] = useQueries({ queries: [{ queryKey: key, queryFn: load }] })
      const save = useMutation({
        mutationFn: async () => 'ok',
        onSuccess: () => cache.invalidateQueries({ queryKey: key }),
      })
      const pages = useInfiniteQuery({
        queryKey: ['pages'], initialPageParam: 1,
        queryFn: async ({ pageParam }) => pageParam,
        getNextPageParam: page => page + 1,
      })
      return h('div', null,
        h('button', { onClick: () => save.mutate() }, item?.data),
        h('button', { onClick: () => pages.fetchNextPage() }, pages.data?.pages.join(',')))
    }
    root.render(h(QueryClientProvider, { client: cache }, h(Editor)))
    await vi.waitFor(() => expect(container.textContent).toBe('Draft1'))
    container.querySelectorAll('button')[0]!.click()
    await vi.waitFor(() => expect(container.textContent).toBe('Saved1'))
    container.querySelectorAll('button')[1]!.click()
    await vi.waitFor(() => expect(container.textContent).toBe('Saved1,2'))
    expect(load).toHaveBeenCalledTimes(1)
  })
})
