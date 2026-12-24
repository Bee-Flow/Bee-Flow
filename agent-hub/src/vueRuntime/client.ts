import { Fragment, defineComponent, h, onErrorCaptured, render, type VNode, type VNodeChild } from 'vue'
import { flushRoots } from './hooks'

type Container = Element | ShadowRoot

/** Keep one Vue owner (including its ID sequence) across updates to the same root. */
const Root = defineComponent({
  name: 'WorkspaceRoot',
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    const report = attrs.onUncaughtError
    if (typeof report === 'function') {
      onErrorCaptured((cause, _, info) => {
        report(cause, { componentStack: info })
        return false
      })
    }
    return () => h(Fragment, slots.default?.() ?? [])
  },
})

interface RootOptions {
  onUncaughtError?: (error: unknown, detail: { componentStack: string }) => void
}

export function createRoot(container: Container, options: RootOptions = {}) {
  let mounted: VNode | null = null
  return {
    render(children: VNodeChild) {
      if (!mounted) container.replaceChildren()
      mounted = h(Root, { ...options }, { default: () => children })
      render(mounted, container)
      if (mounted.component) flushRoots.set(mounted.component, () => render(mounted, container))
    },
    unmount() {
      if (mounted?.component) flushRoots.delete(mounted.component)
      if (mounted) render(null, container)
      mounted = null
    },
  }
}

export default { createRoot }
