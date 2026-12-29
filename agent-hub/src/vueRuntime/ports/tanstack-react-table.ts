import { isVNode } from 'vue'
import {
    constructTable,
    type RowData,
    type Table,
    type TableFeatures,
    type TableOptions,
} from '@tanstack/table-core'
import { table_setOptions } from '@tanstack/table-core/static-functions'
import { storeReactivityBindings } from '@tanstack/table-core/store-reactivity-bindings'
import { component, h, useState, useSyncExternalStore, type ReactNode } from '../index.ts'

export * from '@tanstack/table-core'

export function useTable<TFeatures extends TableFeatures, TData extends RowData>(
    options: TableOptions<TFeatures, TData>,
): Table<TFeatures, TData> {
    const [binding] = useState(() => {
        const table = constructTable<TFeatures, TData>({
            ...options,
            features: { coreReactivityFeature: storeReactivityBindings(), ...options.features },
        })
        // Options are updated during the current render. Ignore only the
        // synchronous notification they generate, otherwise fresh controlled
        // values (e.g. pagination) can trigger an endless render loop.
        let applyingOptions = false
        return {
            table,
            apply(next: TableOptions<TFeatures, TData>) {
                applyingOptions = true
                try {
                    table_setOptions(table, (previous) => ({ ...previous, ...next }))
                } finally {
                    applyingOptions = false
                }
            },
            subscribe(changed: () => void) {
                const subscription = table.store.subscribe(() => {
                    if (!applyingOptions) changed()
                })
                return () => subscription.unsubscribe()
            },
        }
    })
    binding.apply(options)
    useSyncExternalStore(binding.subscribe, () => binding.table.store.get())
    return binding.table
}

const RenderTemplate = component(function RenderTemplate({
    render,
    context,
}: {
    render: (context: unknown) => ReactNode
    context: unknown
}) {
    return render(context)
})

export function flexRender<Context>(template: unknown, context: Context): ReactNode {
    if (typeof template === 'function') {
        // The core also supplies plain template functions that never pass through the converter.
        return h(RenderTemplate, { key: template, render: template, context })
    }
    if (template && typeof template === 'object' && !Array.isArray(template) && !isVNode(template)) {
        return h(template, context as Record<string, unknown>)
    }
    return (template ?? null) as ReactNode
}
