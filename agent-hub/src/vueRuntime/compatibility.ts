import {
  Fragment, Suspense as VueSuspense, Teleport, cloneVNode, defineAsyncComponent, getCurrentInstance,
  h as vueH, isVNode, nextTick, onErrorCaptured, shallowRef,
  type Component as VueComponent, type VNode,
} from 'vue'
import {
  component, contexts, wrapped, scheduleSync, useImperativeHandle as imperativeHandle,
  useLayoutEffect as layoutEffect, useRef as refSlot,
  type Key, type ReactNode, type Ref,
} from './hooks'
import { normalizeHost, normalizeStyle, type HostProps } from './host'

export { Fragment }
type ErrorInfo = { componentStack: string }

export abstract class Component<P = {}, S = {}> {
  props: Readonly<P>
  state!: Readonly<S>

  constructor(props: P) {
    this.props = props
  }

  setState(next: Partial<S> | ((previous: Readonly<S>, props: Readonly<P>) => Partial<S> | null), callback?: () => void) {
    const patch = typeof next === 'function' ? next(this.state, this.props) : next
    if (patch) this.state = { ...this.state, ...patch }
    if (callback) void nextTick(callback)
  }

  abstract render(): ReactNode
  componentDidCatch?(error: Error, info: ErrorInfo): void
  componentDidMount?(): void
  componentDidUpdate?(previousProps: Readonly<P>, previousState: Readonly<S>): void
  componentWillUnmount?(): void
}

type Model = Component<HostProps, Record<string, unknown>>
type ComponentClass = (new (props: HostProps) => Model) & {
  getDerivedStateFromProps?: (props: HostProps, state: unknown) => object | null
  getDerivedStateFromError?: (error: Error) => object | null
}

const classes = new WeakMap<ComponentClass, VueComponent>()
function classView(Type: ComponentClass): VueComponent {
  const cached = classes.get(Type)
  if (cached) return cached
  const wrapper = component((props: Record<string, unknown>, ref: Ref<Model>) => {
    const instance = refSlot<Model | null>(null)
    if (!instance.current) {
      const model = new Type(props)
      const state = shallowRef(model.state)
      const owner = getCurrentInstance()!
      Object.defineProperty(model, 'state', {
        get: () => state.value,
        set: value => { state.value = value; scheduleSync(owner) },
      })
      instance.current = model
      onErrorCaptured((cause, _source, info) => {
        if (!Type.getDerivedStateFromError && !model.componentDidCatch) return
        const error = cause instanceof Error ? cause : new Error(String(cause))
        const next = Type.getDerivedStateFromError?.(error)
        if (next) model.setState(next)
        model.componentDidCatch?.(error, { componentStack: info })
        return false
      }, owner)
    }
    const model = instance.current
    const previousProps = model.props
    model.props = props
    const previousState = refSlot(model.state)
    const derived = Type.getDerivedStateFromProps?.(props, model.state)
    if (derived) model.state = { ...model.state, ...derived }
    const mounted = refSlot(false)
    imperativeHandle(ref, () => model, [model])
    layoutEffect(() => {
      if (mounted.current) model.componentDidUpdate?.(previousProps, previousState.current)
      else model.componentDidMount?.()
      mounted.current = true
      previousState.current = model.state
    })
    layoutEffect(() => () => model.componentWillUnmount?.(), [])
    return model.render()
  })
  classes.set(Type, wrapper)
  return wrapper
}

function resolveType(type: unknown): VueComponent {
  if (!type || (typeof type !== 'object' && typeof type !== 'function')) {
    throw new TypeError('Expected a component or element name')
  }
  if (typeof type === 'function' && type.prototype instanceof Component) return classView(type as ComponentClass)
  // Vue functional components such as Lucide receive a second argument with slots.
  if (typeof type === 'function' && type.length < 2 && !('props' in type) && !('emits' in type)) {
    return component(type as (props: HostProps) => ReactNode)
  }
  return contexts.get(type) ?? type as VueComponent
}

function componentVNode(type: VueComponent, props: HostProps, children: unknown) {
  if (wrapped.has(type)) {
    const { ref, ...attributes } = props
    if (ref !== undefined) attributes.forwardedRef = ref
    if (children !== undefined) attributes.children = children
    return vueH(type, attributes)
  }
  if ('className' in props) {
    props.class = [props.class, props.className]
    delete props.className
  }
  if ('style' in props) props.style = normalizeStyle(props.style)
  return vueH(type, props, children === undefined ? undefined : { default: () => children })
}

function hostNode(tag: string, attrs: HostProps, children: ReactNode): VNode {
  // Markdown headings recurse through child.props.children to generate anchors.
  // Non-enumerable props stay out of Vue's DOM patch.
  if (children != null) Object.defineProperty(attrs, 'children', { value: children })
  const content = 'innerHTML' in attrs || typeof children === 'boolean' ? undefined : children
  return vueH(tag, attrs, content ?? undefined)
}

export function h(type: unknown, properties?: HostProps | null, ...provided: unknown[]): VNode {
  const { children: supplied, ...props } = properties ?? {}
  const children = provided.length > 1 ? provided : provided.length === 1 ? provided[0] : supplied
  if (typeof type === 'string') {
    const hostProps = normalizeHost(type, props)
    return hostNode(type, hostProps, children as ReactNode)
  }
  if (type === Fragment) return vueH(Fragment, props, Array.isArray(children) ? children : [children as ReactNode])
  if (type === VueSuspense) {
    const { fallback, ...options } = props
    // Vue Suspense accepts a single root. JSX often passes a list of conditional siblings.
    const root = (value: unknown) => {
      const nodes = childArray(value as ReactNode)
      return nodes.length === 1 ? nodes[0] : vueH(Fragment, null, nodes)
    }
    return vueH(VueSuspense, { timeout: 0, ...options }, { default: () => root(children), fallback: () => root(fallback) })
  }
  return componentVNode(resolveType(type), props, children)
}

export const createElement = h
export const Suspense = VueSuspense
export const StrictMode = Fragment
export function isValidElement<P = unknown>(input: unknown): input is VNode & { props: P } {
  return isVNode(input)
}

type View<P extends object> = (props: P) => ReactNode

export function memo<P extends object>(view: View<P>): View<P>
export function memo<P extends object>(view: View<P>, compare: (previous: P, next: P) => boolean): VueComponent
export function memo<P extends object>(
  view: View<P>, compare?: (previous: P, next: P) => boolean,
): View<P> | VueComponent {
  // Plain functions are wrapped once by resolveType. Vue already compares
  // parent props before updating a component.
  if (!compare) return view
  return component((props: P) => {
    const last = refSlot<{ props: P; node: VNode }>()
    if (!last.current || !compare(last.current.props, props)) last.current = { props, node: h(view, { ...props } as HostProps) }
    return last.current.node
  })
}

export function cloneElement(vnode: VNode, props?: HostProps | null, ...children: ReactNode[]): VNode {
  if (typeof vnode.type === 'string') {
    const { children: supplied = vnode.props?.children ?? vnode.children, ...overrides } = props ?? {}
    const attrs: HostProps = { ...vnode.props }
    const patch = normalizeHost(vnode.type, overrides)
    if (!('ref' in overrides)) delete patch.onVnodeBeforeUpdate
    else {
      delete attrs.onVnodeMounted
      delete attrs.onVnodeUpdated
      delete attrs.onVnodeBeforeUnmount
    }
    const content = children.length > 1 ? children : children.length === 1 ? children[0] : supplied
    return hostNode(vnode.type, { ...attrs, ...patch }, content)
  }
  if (children.length || wrapped.has(vnode.type as object)) return h(vnode.type, { ...vnode.props, ...props }, ...children)
  return cloneVNode(vnode, props)
}

export function jsx(type: unknown, props: HostProps, key?: Key) {
  return h(type, key === undefined ? props : { ...props, key })
}
export const jsxs = jsx
export const jsxDEV = jsx

export function createPortal(children: ReactNode, target: string | HTMLElement, key?: Key) {
  return vueH(Teleport, { to: target, key }, Array.isArray(children) ? children : [children])
}

export function lazy<T>(load: () => Promise<{ default: T }>): VueComponent {
  const view = defineAsyncComponent(async () => {
    const { default: resolved } = await load()
    return component((props: HostProps) => h(resolved, props))
  })
  wrapped.add(view)
  return view
}

function childArray(children: ReactNode): ReactNode[] {
  return Array.isArray(children) ? (children as unknown[]).flat(Infinity).filter(child => child != null && typeof child !== 'boolean') as ReactNode[] :
    children == null || typeof children === 'boolean' ? [] : [children]
}

export const Children = {
  toArray: childArray,
  count: (children: ReactNode) => childArray(children).length,
  forEach: (children: ReactNode, callback: (child: ReactNode, index: number) => void) => childArray(children).forEach(callback),
  map: <T>(children: ReactNode, callback: (child: ReactNode, index: number) => T) => childArray(children).map(callback),
  only(children: ReactNode): VNode {
    if (!isVNode(children)) throw new Error('Expected one child element')
    return children
  },
}

export {
  act, component, createContext, createRef, flushSync, forwardRef,
  useCallback, useContext, useDeferredValue, useEffect, useEffectEvent, useId, useImperativeHandle,
  useLayoutEffect, useLayoutEffect as useInsertionEffect, useMemo, useReducer, useRef, useState,
  useSyncExternalStore,
} from './hooks'
export type { ReactNode, Ref } from './hooks'
