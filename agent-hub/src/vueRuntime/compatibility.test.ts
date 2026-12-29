import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as native, nextTick, type FunctionalComponent } from 'vue'
import { createRoot } from './client'
import {
  Component, Fragment, Suspense, cloneElement, createContext, createPortal, createRef, flushSync, forwardRef,
  h, jsx, jsxs, lazy, useContext, useDeferredValue, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef,
  useState, useSyncExternalStore, type ReactNode, type Ref,
} from './index'

describe('Vue JSX runtime', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(() => {
    root.unmount()
    host.remove()
  })

  it('retains the right state and ID while moving keyed plain function components', async () => {
    const cleanup = vi.fn()
    function Counter({ label }: { label: string }) {
      const [count, add] = useReducer((current: number, by: number) => current + by, 0)
      const id = useId()
      useEffect(() => () => cleanup(label), [label])
      return jsx('button', { id, onClick: () => add(1), children: label + count })
    }
    const group = (...labels: string[]) => jsxs(Fragment, { children: labels.map(label => jsx(Counter, { label }, label)) })
    root.render(group('a', 'b'))
    const [a, b] = host.querySelectorAll('button')
    expect(a.id).not.toBe(b.id)
    await userEvent.setup().click(a)
    root.render(group('b', 'a'))
    expect(host.lastElementChild).toBe(a)
    expect(a.textContent).toBe('a1')
    expect(cleanup).not.toHaveBeenCalled()
    root.render(group('b'))
    expect(cleanup.mock.calls).toEqual([['a']])
  })

  it('commits discarded edits and updates the navigation guard before leaving', () => {
    let canLeave = false
    let discard!: () => void
    function Editor() {
      const [dirty, setDirty] = useState(true)
      discard = () => setDirty(false)
      useLayoutEffect(() => { canLeave = !dirty }, [dirty])
      return h('span', null, dirty ? 'Draft' : 'Saved')
    }
    root.render(h(Editor))
    expect(flushSync(() => { discard(); return 'ok' })).toBe('ok')
    expect(canLeave).toBe(true)
    expect(host.textContent).toBe('Saved')
  })

  it('passes changing context through a stable child and a portal, then removes the portal', async () => {
    const target = document.createElement('aside')
    const language = createContext('en')
    const Text = () => h('b', null, useContext(language))
    function Provider({ value }: { value: string }) {
      const child = useMemo(() => createPortal(h(Text), target), [])
      return h(language, { value }, child)
    }
    root.render(h(Provider, { value: 'nl' }))
    expect(target.textContent).toBe('nl')
    root.render(h(Provider, { value: 'en' }))
    await nextTick()
    expect(target.textContent).toBe('en')
    root.unmount()
    expect(target.childNodes.length).toBe(0)
  })

  it('passes slots to native Vue views and two-argument functional icons', () => {
    const Icon: FunctionalComponent = (_, { slots }) => native('svg', null, slots.default?.())
    const View = defineComponent({ setup: (_, { slots }) => () => native('div', null, slots.default?.()) })
    root.render(h(View, null, h(Icon, { className: 'small' }, h('path', { strokeWidth: 2 }))))
    expect(host.querySelector('div svg.small path')?.getAttribute('stroke-width')).toBe('2')
  })

  it('releases callback refs per node, including replacements and removals', () => {
    const release = vi.fn()
    const bind = vi.fn((node: Element | null) => () => release(node?.id))
    const other = createRef<HTMLDivElement>()
    function List({ first }: { first?: Ref<HTMLDivElement> }) {
      return h('section', null, h('div', { id: 'a', ref: first }), h('div', { id: 'b', ref: bind }))
    }
    root.render(h(List, { first: bind }))
    root.render(h(List, { first: other }))
    expect(other.current?.id).toBe('a')
    expect(bind).toHaveBeenCalledTimes(2)
    expect(release.mock.calls).toEqual([['a']])
    root.render(h(List))
    expect(other.current).toBeNull()
    root.unmount()
    expect(release.mock.calls).toEqual([['a'], ['b']])
  })

  it('supports direct ref props, forwarded refs, cloned elements and imperative handles', async () => {
    const Button = ({ ref }: { ref: Ref<HTMLButtonElement> }) => h('button', { ref })
    const button = createRef<HTMLButtonElement>()
    const api = createRef<{ focus(): void }>()
    const Action = forwardRef<{ focus(): void }>((_, ref) => {
      useImperativeHandle(ref, () => ({ focus: () => button.current?.focus() }), [])
      return cloneElement(h(Button, { ref: button }), { 'aria-label': 'Save' })
    })
    root.render(h(Action, { ref: api }))
    api.current?.focus()
    expect(document.activeElement).toBe(host.firstElementChild)
    root.unmount()
    expect(button.current).toBeNull()
    expect(api.current).toBeNull()
  })

  it('escapes text, maps styles and captures typed edits, focus and keyboard events', async () => {
    const edit = vi.fn()
    const focus = vi.fn()
    const key = vi.fn()
    function Form() {
      const [value, setValue] = useState('')
      return h('section', { onFocus: focus, onKeyDownCapture: key },
        h('label', { htmlFor: 'name', style: { padding: 5, opacity: 0.6 } }, '<em>Name</em>'),
        h('input', { id: 'name', autoFocus: true, value, onChange: (event: { nativeEvent: Event; currentTarget: HTMLInputElement }) => {
          edit(event.nativeEvent.type)
          setValue(event.currentTarget.value)
        } }),
        h('output', null, value),
      )
    }
    root.render(h(Form))
    const input = host.querySelector('input')!
    expect(input.labels?.[0].innerHTML).toBe('&lt;em&gt;Name&lt;/em&gt;')
    expect(input.labels?.[0].style.cssText).toContain('padding: 5px')
    expect(input.labels?.[0].style.opacity).toBe('0.6')
    expect(document.activeElement).toBe(input)
    await userEvent.setup().keyboard('Hi')
    expect(focus).toHaveBeenCalledOnce()
    expect(key).toHaveBeenCalledTimes(2)
    expect(edit.mock.calls).toEqual([['input'], ['input']])
    expect(host.querySelector('output')?.textContent).toBe('Hi')
  })

  it('preserves host children for markdown headings and replaces cloned callbacks and refs', async () => {
    const first = createRef<HTMLButtonElement>()
    const last = createRef<HTMLButtonElement>()
    const oldClick = vi.fn()
    const click = vi.fn()
    const title = h('em', null, 'Title')
    expect(title.props?.children).toBe('Title')
    const original = h('button', { onClick: oldClick, ref: first }, title)
    root.render(cloneElement(original, { ref: last, onClick: click }))
    expect(first.current).toBeNull()
    expect(last.current).toBe(host.firstElementChild)
    expect(last.current?.textContent).toBe('Title')
    await userEvent.setup().click(last.current!)
    expect(oldClick).not.toHaveBeenCalled()
    expect(click).toHaveBeenCalledOnce()
  })

  it('applies select defaults, SVG attributes and safe spread attributes', () => {
    root.render(h(Fragment, null,
      h('select', { defaultValue: 'admin' }, h('option', null, 'user'), h('option', null, 'admin')),
      h('svg', null, h('stop', { stopColor: 'red' })),
      h('a', { href: ' java\nscript:void(0)', onclick: 'invalid', '.innerHTML': '<b>escaped</b>' }, 'safe')))
    expect(host.querySelector('select')?.value).toBe('admin')
    expect(host.querySelector('stop')?.getAttribute('stop-color')).toBe('red')
    expect(host.querySelector('a')?.outerHTML).toBe('<a>safe</a>')
  })

  it('keeps raw HTML opt-in and clears stale markup', () => {
    const markup = '<b>Preview</b>'
    root.render(h('article', { dangerouslySetInnerHTML: { __html: markup } }))
    expect(host.querySelector('article b')?.textContent).toBe('Preview')
    root.render(h('article', { innerHTML: markup }, markup))
    expect(host.querySelector('b')).toBeNull()
    expect(host.textContent).toBe(markup)
  })

  it('filters mixed-case attributes without dropping ordinary links and form actions', () => {
    root.render(h(Fragment, null,
      h('a', { href: '/app', OnClick: 'invalid', '^id': 'forced', outerHTML: 'invalid' }, 'Home'),
      h('form', { action: '/save' }, h('button', { formAction: '\tJaVA\rscript:void(0)' }, 'Save'))))
    expect(host.querySelector('a')?.outerHTML).toBe('<a href="/app">Home</a>')
    expect(host.querySelector('form')?.getAttribute('action')).toBe('/save')
    expect(host.querySelector('button')?.hasAttribute('formaction')).toBe(false)
  })

  it('tracks external stores and disconnects on unmount', async () => {
    let snapshot = 'start'
    let notify!: () => void
    const release = vi.fn()
    const subscribe = (changed: () => void) => { notify = changed; return release }
    const View = () => h('span', null, useSyncExternalStore(subscribe, () => snapshot))
    root.render(h(View))
    snapshot = 'end'
    notify()
    await nextTick()
    expect(host.textContent).toBe('end')
    root.unmount()
    expect(release).toHaveBeenCalledOnce()
  })

  it('removes the previous route while the next section is loading', async () => {
    let finish!: (value: { default: () => string }) => void
    const pending = new Promise<{ default: () => string }>(resolve => { finish = resolve })
    const Next = lazy(() => pending)
    const show = (child: ReactNode) => root.render(h(Suspense, { fallback: 'Loading' }, child))
    show(h('button', null, 'Edit previous section'))
    expect(host.querySelector('button')).toBeTruthy()
    show(h(Next))
    await nextTick()
    expect(host.querySelector('button')).toBeNull()
    expect(host.textContent).toBe('Loading')
    finish({ default: () => 'Next section' })
    await vi.waitFor(() => expect(host.textContent).toBe('Next section'))
  })

  it('cleans up layout effects before removal and nested views after removal', () => {
    const phases: boolean[] = []
    function View() {
      const node = useRef<HTMLDivElement>(null)
      const track = () => {
        const element = node.current!
        return () => { phases.push(element.isConnected) }
      }
      useLayoutEffect(track, [])
      useEffect(track, [])
      return h('div', { ref: node })
    }
    root.render(h(View))
    root.unmount()
    expect(phases).toEqual([true, false])
  })

  it('keeps only the latest deferred filter and cancels pending frames on unmount', async () => {
    vi.useFakeTimers()
    try {
      function Filter({ value }: { value: string }) {
        return h('span', null, useDeferredValue(value))
      }
      const show = (value: string) => root.render(h(Filter, { value }))
      show('initial')
      show('older')
      show('latest')
      expect(host.textContent).toBe('initial')
      vi.advanceTimersToNextFrame()
      await nextTick()
      expect(host.textContent).toBe('latest')
      show('pending')
      root.unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders lazy functions inside suspense with the right props', async () => {
    const Page = lazy(async () => ({ default: ({ title }: { title: string }) => h('h1', null, title) }))
    root.render(h(Suspense, { fallback: 'Loading' }, h(Page, { title: 'Workspace' })))
    expect(host.textContent).toBe('Loading')
    await vi.waitFor(() => expect(host.textContent).toBe('Workspace'))
  })

  it('captures render failures in a class boundary and renders its fallback', async () => {
    const report = vi.fn()
    class Boundary extends Component<{ children?: ReactNode; version: number }, { failed: boolean; version: number }> {
      state = { failed: false, version: 1 }
      static getDerivedStateFromProps({ version }: { version: number }, state: { version: number }) {
        return version === state.version ? null : { failed: false, version }
      }
      static getDerivedStateFromError() { return { failed: true } }
      componentDidCatch(error: Error) { report(error.message) }
      render() { return this.state.failed ? h('p', null, 'Unavailable') : this.props.children }
    }
    const Broken = () => { throw new Error('test failure') }
    root.render(h(Boundary, { version: 1 }, h(Broken)))
    await nextTick()
    expect(host.textContent).toBe('Unavailable')
    expect(report.mock.calls).toEqual([['test failure']])
    root.render(h(Boundary, { version: 2 }, h('p', null, 'Fixed')))
    expect(host.textContent).toBe('Fixed')
  })
})
