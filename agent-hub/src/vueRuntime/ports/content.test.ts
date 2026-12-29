import { afterEach, expect, it, vi } from 'vitest'
import { render, nextTick } from 'vue'
import { h } from '../index.ts'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import monacoLoader from '@monaco-editor/loader'
import Editor, { loader } from './monaco-editor-react.ts'
import Markdown from './react-markdown.ts'

const root = document.createElement('div')
afterEach(() => {
    render(null, root)
    vi.restoreAllMocks()
})

it('renders raw HTML as inert text and sanitizes links and images', () => {
    render(h(Markdown, {}, '<button>Press</button> [link](javascript:open) ![alt](data:text/html,test)'), root)
    expect(root.querySelector('button')).toBeNull()
    expect(root.textContent).toContain('<button>')
    expect(root.querySelector('a')?.getAttribute('href')).toBe('')
    expect(root.querySelector('img')?.getAttribute('src')).toBe('')
})

it('preserves the deferred remote image component and the blog URL policy', () => {
    const components = { img: ({ src }: { src: unknown }) => h('span', {}, String(src)) }
    const transform = vi.fn((url: string, key: string) => (key === 'href' ? '/blog/' + url : url))
    render(
        h(
            Markdown,
            { components, skipHtml: true, urlTransform: transform },
            '<em>Words</em> [link](note) ![photo](https://elsewhere.invalid/photo)',
        ),
        root,
    )
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('span')?.textContent).toBe('https://elsewhere.invalid/photo')
    expect(root.querySelector('a')?.getAttribute('href')).toBe('/blog/note')
    expect(root.textContent).not.toContain('<em>')
})

it('keeps GFM, math and inline-only rendering', () => {
    render(
        h(
            Markdown,
            { remarkPlugins: [remarkGfm, remarkMath], rehypePlugins: [rehypeKatex] },
            '| A | B |\n|---|---|\n| $x$ | y |',
        ),
        root,
    )
    expect(root.querySelector('td .katex')).toBeTruthy()
    render(h(Markdown, { allowedElements: ['strong'], unwrapDisallowed: true }, '## Test **bold**'), root)
    expect(root.querySelector('h2')).toBeNull()
    expect(root.querySelector('strong')?.textContent).toBe('bold')
})

it('blocks external editor loaders and reports local startup failure', async () => {
    expect(() => loader.config({ paths: { vs: 'https://elsewhere.invalid/vs' } })).toThrow()
    const config = vi.spyOn(monacoLoader, 'config')
    const init = vi.spyOn(monacoLoader, 'init').mockImplementation(() => {
        throw Error('offline')
    })
    const onUnavailable = vi.fn()
    loader.config({ paths: { vs: '/embed/monaco/vs' } })
    render(h(Editor, { onUnavailable }), root)
    await nextTick()
    expect(config).toHaveBeenCalledWith({ paths: { vs: window.location.origin + '/embed/monaco/vs' } })
    expect(init).toHaveBeenCalledOnce()
    expect(onUnavailable).toHaveBeenCalledOnce()
})

it('only emits user changes and disposes the model, editor and listener', async () => {
    let value = 'original'
    let edited = () => {}
    const model = { dispose: vi.fn() }
    const subscription = { dispose: vi.fn() }
    const editor = {
        getValue: () => value,
        setValue: (next: string) => {
            value = next
            edited()
        },
        dispose: vi.fn(),
        onDidChangeModelContent: (listener: () => void) => {
            edited = listener
            return subscription
        },
    }
    const sdk = { editor: { createModel: () => model, create: () => editor } }
    const loading = Object.assign(Promise.resolve(sdk), { cancel: vi.fn() })
    vi.spyOn(monacoLoader, 'init').mockReturnValue(loading as ReturnType<typeof monacoLoader.init>)
    const onChange = vi.fn()
    render(h(Editor, { value, onChange }), root)
    await nextTick()
    render(h(Editor, { value: 'external', onChange }), root)
    await nextTick()
    expect(value).toBe('external')
    expect(onChange).not.toHaveBeenCalled()
    editor.setValue('typed')
    expect(onChange).toHaveBeenCalledWith('typed', undefined)
    render(null, root)
    expect(model.dispose).toHaveBeenCalledOnce()
    expect(editor.dispose).toHaveBeenCalledOnce()
    expect(subscription.dispose).toHaveBeenCalledOnce()
})
