import monacoLoader from '@monaco-editor/loader'
import { component, h, useEffect, useRef } from '../index.ts'
import type { editor } from 'monaco-editor'

export type Monaco = typeof import('monaco-editor')
let localBundle: string | undefined
export const loader = {
    config({ paths }: { paths: { vs: string } }) {
        const path = new URL(paths.vs, window.location.origin)
        if (
            path.origin !== window.location.origin ||
            !/^https?:$/.test(path.protocol) ||
            path.username ||
            path.password
        )
            throw Error('Use the local Monaco bundle')
        localBundle = path.href
    },
}

interface Props {
    width?: string | number
    height?: string | number
    value?: string
    language?: string
    theme?: string
    path?: string
    options?: editor.IStandaloneEditorConstructionOptions
    onChange?: (value: string, event: editor.IModelContentChangedEvent) => void
    beforeMount?: (monaco: Monaco) => void
    onMount?: (editor: editor.IStandaloneCodeEditor, monaco: Monaco) => void
    onLoadFailed?: () => void
    onUnavailable?: () => void
}

// Never let the AMD loader fall back to its public CDN, including on direct mounts.
function loadEditor() {
    if (!localBundle) {
        const base = import.meta.env.BASE_URL || '/'
        loader.config({ paths: { vs: base.replace(/\/?$/, '/') + 'monaco/vs' } })
    }
    monacoLoader.config({ paths: { vs: localBundle } })
    return monacoLoader.init()
}

function mountEditor(monaco: Monaco, element: HTMLElement, current: { current: Props }) {
    const props = current.current
    props.beforeMount?.(monaco)
    const uri = props.path ? monaco.Uri.parse(props.path) : undefined
    const model = monaco.editor.createModel(props.value ?? '', props.language, uri)
    let view: editor.IStandaloneCodeEditor | undefined
    let listener: { dispose(): void } | undefined
    let updating = false

    function dispose() {
        listener?.dispose()
        view?.dispose()
        model.dispose()
    }
    function update(next: Props) {
        if (!view) return
        if (next.value !== undefined && next.value !== view.getValue()) {
            updating = true
            try {
                view.setValue(next.value)
            } finally {
                updating = false
            }
        }
        if (next.language && model.getLanguageId() !== next.language)
            monaco.editor.setModelLanguage(model, next.language)
        if (next.theme) monaco.editor.setTheme(next.theme)
        if (next.options) view.updateOptions(next.options)
    }
    try {
        const instance = monaco.editor.create(element, {
            automaticLayout: true,
            ...props.options,
            theme: props.theme,
            model,
        })
        view = instance
        listener = instance.onDidChangeModelContent((event) => {
            if (!updating) current.current.onChange?.(instance.getValue(), event)
        })
        props.onMount?.(instance, monaco)
        return { dispose, update }
    } catch (error) {
        dispose()
        throw error
    }
}

export default component(function Editor(props: Props) {
    const mount = useRef<HTMLDivElement>(null)
    const current = useRef(props)
    current.current = props
    const session = useRef<ReturnType<typeof mountEditor>>(null)
    useEffect(() => {
        let disposed = false
        let load: ReturnType<typeof loadEditor> | undefined
        const failed = () => {
            if (!disposed) (current.current.onLoadFailed ?? current.current.onUnavailable)?.()
        }
        try {
            load = loadEditor()
            load.then((monaco: Monaco) => {
                if (disposed || !mount.current) return
                session.current = mountEditor(monaco, mount.current, current)
            }).catch(failed)
        } catch {
            failed()
        }
        return () => {
            disposed = true
            load?.cancel()
            session.current?.dispose()
            session.current = null
        }
    }, [props.path])
    useEffect(() => {
        session.current?.update(current.current)
    }, [props.value, props.theme, props.options, props.language])
    return h('div', { ref: mount, style: { width: props.width ?? '100%', height: props.height ?? '100%' } })
})
