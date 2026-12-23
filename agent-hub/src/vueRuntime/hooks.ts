import {
  defineComponent, getCurrentInstance, inject, onBeforeUnmount, onMounted, onUnmounted, onUpdated,
  provide, shallowRef, useId as vueId, type Component as VueComponent, type InjectionKey,
  type VNodeChild, type ComponentInternalInstance, nextTick,
} from 'vue'

export type ReactNode = VNodeChild
type SetStateAction<T> = T | ((previous: T) => T)
type Dispatch<T> = (value: T) => void
type RefObject<T> = { current: T }
export type Ref<T> = RefObject<T | null> | ((value: T | null) => void | (() => void)) | null
type ForwardedRef<T> = Ref<T>
export type Key = string | number | symbol
type Effect = () => void | (() => void)
type Deps = readonly unknown[]
type EffectSlot = { deps?: Deps; pending?: Effect; cleanup?: () => void }
type Slots = { cursor: number; values: unknown[]; layout: EffectSlot[]; passive: EffectSlot[] }
let current: Slots | undefined

function slot<T>(init: () => T): T {
  if (!current) throw new Error('Hooks require a Vue port component render')
  const index = current.cursor++
  if (index === current.values.length) current.values.push(init())
  return current.values[index] as T
}

function runEffects(effects: EffectSlot[]) {
  for (const effect of effects) {
    if (!effect.pending) continue
    const action = effect.pending
    effect.pending = undefined
    effect.cleanup?.()
    effect.cleanup = undefined
    const cleanup = action()
    if (typeof cleanup === 'function') effect.cleanup = cleanup
  }
}

// Only renders touched by a synchronous transaction bypass Vue's microtask queue.
export const flushRoots = new WeakMap<ComponentInternalInstance, () => void>()
const commits = new WeakMap<ComponentInternalInstance, () => void>()
let synchronous: Set<ComponentInternalInstance> | undefined

export function flushSync<T>(action: () => T): T {
  const parent = synchronous
  const queue = synchronous = new Set<ComponentInternalInstance>()
  try {
    const result = action()
    for (const owner of queue) {
      if (commits.has(owner)) owner.update()
    }
    // Rendering the existing root also drains Vue's mounted/updated hooks
    // (including descendant refs) without waiting for the scheduled microtask.
    for (const root of new Set([...queue].map(owner => owner.root))) flushRoots.get(root)?.()
    for (const owner of [...queue].reverse()) commits.get(owner)?.()
    return result
  } finally {
    synchronous = parent
  }
}

export function scheduleSync(owner: ComponentInternalInstance) {
  synchronous?.add(owner)
}

export async function act<T>(action: () => T): Promise<Awaited<T>> {
  const result = await flushSync(action)
  await nextTick()
  return result
}

const views = new WeakMap<object, VueComponent>()
export const wrapped = new WeakSet<object>()
type Renderer<P, T> = ((props: P, ref: Ref<T>) => unknown) & { displayName?: string }

export function component<P extends object, T>(render: Renderer<P, T>): VueComponent {
  const cached = views.get(render)
  if (cached) return cached
  const view = defineComponent({
    name: 'Jsx' + (render.displayName || render.name || 'View'),
    inheritAttrs: false,
    setup(_props, { attrs, slots }) {
      const state: Slots = { cursor: 0, values: [], layout: [], passive: [] }
      const commit = () => {
        runEffects(state.layout)
        runEffects(state.passive)
      }
      const owner = getCurrentInstance()!
      commits.set(owner, commit)
      onMounted(commit)
      onUpdated(commit)
      onBeforeUnmount(() => {
        commits.delete(owner)
        for (const effect of state.layout) effect.cleanup?.()
      })
      // Passive owners (notably nested Vue views) need a detached host.
      onUnmounted(() => {
        for (const effect of state.passive) effect.cleanup?.()
      })
      return () => {
        const { forwardedRef, ...props } = attrs
        if (forwardedRef !== undefined && render.length < 2) props.ref = forwardedRef
        if (!('children' in props) && slots.default) props.children = slots.default()
        state.cursor = 0
        const previous = current
        current = state
        try {
          // Vue exposes undeclared JSX props through its untyped attr bag.
          return render(props as P, (forwardedRef ?? null) as Ref<T>) as ReactNode
        } finally {
          current = previous
        }
      }
    },
  })
  views.set(render, view)
  wrapped.add(view)
  return view
}

function stateSlot<T>(): [T | undefined, Dispatch<SetStateAction<T | undefined>>]
function stateSlot<T>(initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>]
function stateSlot<T>(initial?: T | (() => T)) {
  const state = slot(() => {
    const owner = getCurrentInstance()!
    const value = shallowRef(typeof initial === 'function' ? (initial as () => T)() : initial)
    const set = (action: SetStateAction<T | undefined>) => {
      const next = typeof action === 'function' ? (action as (previous: T | undefined) => T)(value.value) : action
      if (Object.is(next, value.value)) return
      value.value = next
      scheduleSync(owner)
    }
    return { value, set }
  })
  return [state.value.value, state.set]
}

function refSlot<T>(value: T): RefObject<T>
function refSlot<T>(value: T | null): RefObject<T | null>
function refSlot<T = undefined>(): RefObject<T | undefined>
function refSlot<T>(value?: T): RefObject<T | undefined> {
  return slot(() => ({ current: value }))
}

export function createRef<T>(): RefObject<T | null> {
  return { current: null }
}

function sameDeps(previous?: Deps, next?: Deps): boolean {
  return !!previous && !!next && previous.length === next.length &&
    previous.every((value, index) => Object.is(value, next[index]))
}

// Keep a single resource for the lifetime of an owner identity. Updated
// options are delivered by the observer, independently of construction.
export function useOwnedResource<T>(owner: object, create: () => T): T {
  return memoSlot(create, [owner])
}

function memoSlot<T>(calculate: () => T, deps?: Deps): T {
  const memo = slot(() => ({ deps, value: calculate(), initialized: false }))
  if (memo.initialized && !sameDeps(memo.deps, deps)) memo.value = calculate()
  memo.initialized = true
  memo.deps = deps
  return memo.value
}

function callbackSlot<F extends (...args: never[]) => unknown>(callback: F, deps?: Deps): F {
  return memoSlot(() => callback, deps)
}

function eventSlot<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R {
  const event = slot(() => {
    const state = { callback, invoke: (...args: A): R => state.callback(...args) }
    return state
  })
  event.callback = callback
  return event.invoke
}

function effectIn(queue: EffectSlot[], effect: Effect, deps?: Deps) {
  const state = slot<EffectSlot>(() => {
    const entry = {}
    queue.push(entry)
    return entry
  })
  if (sameDeps(state.deps, deps)) return
  state.deps = deps
  state.pending = effect
}

export function useEffect(effect: Effect, deps?: Deps) {
  effectIn(current!.passive, effect, deps)
}

function layoutSlot(effect: Effect, deps?: Deps) {
  effectIn(current!.layout, effect, deps)
}

function reducerSlot<S, A>(reducer: (state: S, action: A) => S, initial: S): [S, Dispatch<A>]
function reducerSlot<S, A, I>(reducer: (state: S, action: A) => S, initial: I, init: (initial: I) => S): [S, Dispatch<A>]
function reducerSlot<S, A, I>(reducer: (state: S, action: A) => S, ...args: [S] | [I, (initial: I) => S]): [S, Dispatch<A>] {
  const [state, set] = stateSlot<S>(() => args.length === 2 ? args[1](args[0]) : args[0])
  const reduce = eventSlot(reducer)
  return [state, callbackSlot((action: A) => set(previous => reduce(previous, action)), [set, reduce])]
}

export function useId(): string {
  return slot(vueId)
}

interface Context<T> {
  key: InjectionKey<() => T>
  initial: T
  Provider: VueComponent
  Consumer: VueComponent
}
export const contexts = new WeakMap<object, VueComponent>()

export function createContext<T>(initial: T): Context<T> {
  const key: Context<T>['key'] = Symbol('context')
  const Provider = defineComponent({
    name: 'ContextProvider',
    inheritAttrs: false,
    setup(_props, { attrs, slots }) {
      provide(key, () => attrs.value as T)
      return () => slots.default?.()
    },
  })
  const Consumer = component(({ children }: { children: (value: T) => ReactNode }) => {
    const provided = inject(key)
    return children(provided ? provided() : initial)
  })
  const context = { key, initial, Provider, Consumer }
  contexts.set(context, Provider)
  return context
}

export function useContext<T>(context: Context<T>): T {
  const value = inject(context.key)
  return value ? value() : context.initial
}

function snapshotSlot<T>(
  subscribe: (changed: () => void) => () => void,
  getSnapshot: () => T,
  _getServerSnapshot?: () => T,
): T {
  const snapshot = getSnapshot()
  const check = eventSlot(getSnapshot)
  const [, forceRender] = stateSlot(0)
  const lastSnapshot = refSlot(snapshot)
  lastSnapshot.current = snapshot
  layoutSlot(() => {
    const changed = () => {
      const next = check()
      if (Object.is(lastSnapshot.current, next)) return
      lastSnapshot.current = next
      forceRender(count => count + 1)
    }
    const unsubscribe = subscribe(changed)
    changed()
    return unsubscribe
  }, [subscribe])
  return snapshot
}

export function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') return ref(value)
  if (ref) ref.current = value
}

export function useImperativeHandle<T, R extends T>(ref: Ref<T> | undefined, create: () => R, deps?: Deps) {
  layoutSlot(() => {
    const cleanup = assignRef(ref, create())
    return () => {
      if (typeof cleanup === 'function') cleanup()
      else assignRef(ref, null)
    }
  }, deps && [...deps, ref])
}

export function forwardRef<T, P extends object = {}>(render: (props: P, ref: ForwardedRef<T>) => ReactNode) {
  return component(render)
}

// Keep typing responsive when filtering the language catalogue. Skip
// superseded values, including if the editor unmounts before the next frame.
export function useDeferredValue<T>(value: T): T {
  const [shown, show] = stateSlot<T>(() => value)
  useEffect(() => {
    if (Object.is(shown, value)) return
    const frame = requestAnimationFrame(() => show(() => value))
    return () => cancelAnimationFrame(frame)
  }, [value, shown, show])
  return shown
}

export {
  callbackSlot as useCallback, eventSlot as useEffectEvent, layoutSlot as useLayoutEffect,
  memoSlot as useMemo, reducerSlot as useReducer, refSlot as useRef, snapshotSlot as useSyncExternalStore,
  stateSlot as useState,
}
