import { unified, type PluggableList } from 'unified'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import type { Root, Element } from 'hast'
import { component, Fragment, jsx, jsxs, memo, type ReactNode } from '../index.ts'

type Renderer = (props: Record<string, unknown>) => ReactNode
export type Components = Record<string, Renderer | string>
type Props = {
    children?: string
    components?: Components
    remarkPlugins?: PluggableList
    rehypePlugins?: PluggableList
    skipHtml?: boolean
    allowedElements?: string[]
    unwrapDisallowed?: boolean
    urlTransform?: (url: string, key: string, node: Element) => string | undefined
}

// Keep component identities stable during streaming so code blocks retain state.
const cache = new WeakMap<Renderer, Renderer>()
function renderer(view: string | Renderer) {
    if (typeof view !== 'function') return view
    const existing = cache.get(view)
    if (existing) return existing
    const wrapped = memo(view)
    cache.set(view, wrapped)
    return wrapped
}

const urlProperties = new Set([
    'src',
    'href',
    'cite',
    'poster',
    'action',
    'formaction',
    'xlinkhref',
    'xlink:href',
    'longdesc',
])
const blockedTags = new Set([
    'script',
    'iframe',
    'object',
    'embed',
    'style',
    'link',
    'meta',
    'base',
    'foreignobject',
])
function safeUrl(url: string) {
    const clean = url.replace(/[\u0000-\u0020\u007f]/g, '')
    if (/^[^/#?]*:/.test(clean) && !/^(?:https?|mailto|ircs?|xmpp):/i.test(clean)) return ''
    return url
}

function cleanProperties(node: Element, transform: Props['urlTransform']) {
    for (const [key, value] of Object.entries(node.properties)) {
        const name = key.toLowerCase()
        // Never pass plugin-provided markup, handlers, or alternate image sources to Vue.
        if (
            name.startsWith('on') ||
            ['dangerouslysetinnerhtml', 'innerhtml', 'srcdoc', 'srcset', 'is'].includes(name)
        ) {
            delete node.properties[key]
        } else if (urlProperties.has(name)) {
            const url = typeof value === 'string' ? value : ''
            node.properties[key] = safeUrl(transform ? (transform(url, key, node) ?? '') : url)
        }
    }
}

function visit(parent: Root | Element, props: Props) {
    for (let i = parent.children.length - 1; i >= 0; i--) {
        const node = parent.children[i]!
        if (node.type === 'raw') {
            if (props.skipHtml) parent.children.splice(i, 1)
            else parent.children.splice(i, 1, { type: 'text', value: node.value })
            continue
        }
        if (node.type !== 'element') continue
        if (blockedTags.has(node.tagName.toLowerCase())) {
            parent.children.splice(i, 1)
            continue
        }
        visit(node, props)
        if (props.allowedElements && !props.allowedElements.includes(node.tagName)) {
            parent.children.splice(i, 1, ...(props.unwrapDisallowed ? node.children : []))
            continue
        }
        cleanProperties(node, props.urlTransform)
    }
}

export default component(function Markdown(props: Props) {
    const processor = unified()
        .use(remarkParse)
        .use(props.remarkPlugins ?? [])
        .use(remarkRehype, { allowDangerousHtml: true })
        .use(props.rehypePlugins ?? [])
    const root = processor.runSync(processor.parse(props.children ?? '')) as Root
    visit(root, props)
    const components = Object.fromEntries(Object.entries(props.components ?? {}).map(([k, v]) => [k, renderer(v)]))
    return toJsxRuntime(root, {
        Fragment,
        jsx,
        jsxs,
        components,
        passKeys: true,
        passNode: true,
        ignoreInvalidStyle: true,
    } as Parameters<typeof toJsxRuntime>[1])
})
