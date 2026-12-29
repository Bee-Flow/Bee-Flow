import type { VNode } from 'vue'
import { assignRef, type Ref } from './hooks'

export type HostProps = Record<string, unknown>
const attributes: Record<string, string> = {
  className: 'class', htmlFor: 'for', tabIndex: 'tabindex', readOnly: 'readonly',
  autoFocus: 'autofocus', autoComplete: 'autocomplete', srcSet: 'srcset',
  defaultValue: 'defaultValue', defaultChecked: 'defaultChecked',
  acceptCharset: 'accept-charset', httpEquiv: 'http-equiv', charSet: 'charset',
  fillRule: 'fill-rule', clipRule: 'clip-rule', strokeWidth: 'stroke-width',
  strokeLinecap: 'stroke-linecap', strokeLinejoin: 'stroke-linejoin',
  strokeDasharray: 'stroke-dasharray', strokeDashoffset: 'stroke-dashoffset',
  fillOpacity: 'fill-opacity', strokeOpacity: 'stroke-opacity', clipPath: 'clip-path',
  stopColor: 'stop-color', stopOpacity: 'stop-opacity', vectorEffect: 'vector-effect',
  textAnchor: 'text-anchor', dominantBaseline: 'dominant-baseline', markerEnd: 'marker-end',
  markerStart: 'marker-start', markerMid: 'marker-mid', strokeMiterlimit: 'stroke-miterlimit',
  fontSize: 'font-size', fontFamily: 'font-family', fontWeight: 'font-weight',
}

const unitlessStyles = new Set((
  'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth boxFlex boxFlexGroup ' +
  'boxOrdinalGroup columnCount columns fillOpacity flex flexGrow flexPositive flexShrink flexNegative flexOrder ' +
  'floodOpacity fontWeight gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd ' +
  'gridColumnSpan gridColumnStart lineClamp lineHeight opacity order orphans scale stopOpacity strokeDasharray ' +
  'strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth tabSize widows zIndex zoom'
).split(' '))

export function normalizeStyle(style: unknown): unknown {
  if (!style || typeof style !== 'object') return style
  if (Array.isArray(style)) return style.map(normalizeStyle)
  return Object.fromEntries(Object.entries(style).map(([name, value]) => {
    const unprefixed = name.replace(/^(?:Webkit|Moz|ms|O)([A-Z])/, (_, first: string) => first.toLowerCase())
    return [name, typeof value === 'number' && value !== 0 && !name.startsWith('--') && !unitlessStyles.has(unprefixed) ?
      value + 'px' : value]
  }))
}

// A ref belongs to a mounted element, not to the render that created its VNode.
// A single callback can be used on multiple keyed siblings with separate cleanup.
const attached = new WeakMap<Element, { ref: Ref<Element>; detach: () => void }>()

function detachRef(node: Element) {
  const prior = attached.get(node)
  attached.delete(node)
  prior?.detach()
}

function attachRef(node: Element, ref: Ref<Element>) {
  if (attached.get(node)?.ref === ref) return
  detachRef(node)
  if (!ref) return
  const cleanup = assignRef(ref, node)
  const detach = typeof cleanup === 'function' ? cleanup : () => {
    if (typeof ref === 'function' || ref.current === node) assignRef(ref, null)
  }
  attached.set(node, { ref, detach })
}

function removeRef(vnode: VNode) {
  detachRef(vnode.el as Element)
}

function bindRef(props: HostProps, ref: Ref<Element>) {
  if (!ref) return
  props.onVnodeMounted = props.onVnodeUpdated = (vnode: VNode) => attachRef(vnode.el as Element, ref)
  delete props.onVnodeBeforeUpdate
  props.onVnodeBeforeUnmount = removeRef
}

function clearPreviousRef(vnode: VNode, previous: VNode) {
  if (previous.props?.onVnodeBeforeUnmount === removeRef) removeRef(vnode)
}

function mountControl(tag: string, input: HostProps, props: HostProps) {
  const selectDefault = tag === 'select' && input.defaultValue != null && input.value == null
  if (selectDefault) delete props.defaultValue
  if (!input.autoFocus && !selectDefault) return
  const mount = props.onVnodeMounted
  props.onVnodeMounted = (vnode: VNode) => {
    const node = vnode.el as HTMLSelectElement
    if (selectDefault) node.value = String(input.defaultValue)
    if (typeof mount === 'function') mount(vnode)
    if (input.autoFocus) node.focus()
  }
}

function listenerName(name: string, tag: string, type: unknown) {
  const capture = name.endsWith('Capture') && !name.endsWith('PointerCapture')
  const event = name.slice(2, capture ? -7 : undefined)
  const textInput = tag === 'textarea' || tag === 'input' && !['checkbox', 'radio', 'file'].includes(String(type))
  const map: Record<string, string> = {
    Change: textInput ? 'input' : 'change', DoubleClick: 'dblclick', Focus: 'focusin', Blur: 'focusout',
  }
  return 'on:' + (map[event] ?? event.toLowerCase()) + (capture ? 'Capture' : '')
}

function listenerFor(callback: (event: Event) => unknown) {
  return (native: Event) => {
    if (!('nativeEvent' in native)) {
      Object.defineProperties(native, {
        nativeEvent: { value: native },
        persist: { value: () => {} },
        isDefaultPrevented: { value: () => native.defaultPrevented },
        isPropagationStopped: { value: () => native.cancelBubble },
      })
    }
    return callback(native)
  }
}

export function normalizeHost(tag: string, input: HostProps): HostProps {
  const props: HostProps = { onVnodeBeforeUpdate: clearPreviousRef }
  for (const [name, value] of Object.entries(input)) {
    if (name === 'suppressContentEditableWarning' || name === 'suppressHydrationWarning') continue
    if (name === 'style') props.style = normalizeStyle(value)
    else if (name === 'dangerouslySetInnerHTML') props.innerHTML = (value as { __html?: string } | null)?.__html
    else if (name === 'ref') bindRef(props, value as Ref<Element>)
    else if (/^on[A-Z]/.test(name) && typeof value === 'function') {
      const event = listenerName(name, tag, input.type)
      const listener = listenerFor(event => value(event))
      props[event] = props[event] ? [props[event], listener] : listener
    } else if (safeAttribute(name, value)) props[attributes[name] ?? name] = value
  }
  mountControl(tag, input, props)
  return props
}

const urlAttributes = new Set(['href', 'src', 'xlinkhref', 'xlink:href', 'action', 'formaction'])
const blockedAttributes = new Set(['innerhtml', 'outerhtml', '__proto__'])

// Only the explicit HTML sink can bypass Vue's text escaping. Exclude Vue's
// force-property syntax and inline event strings from JSX attribute spreads.
function safeAttribute(name: string, value: unknown) {
  const key = name.toLowerCase()
  if (key.startsWith('.') || key.startsWith('^') || key.startsWith('on') || blockedAttributes.has(key)) return false
  if (!urlAttributes.has(key)) return true
  const url = String(value).replace(/[\t\n\r]/g, '').trimStart()
  return !url.toLowerCase().startsWith('javascript:')
}
