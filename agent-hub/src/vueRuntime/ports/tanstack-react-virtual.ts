import {
    Virtualizer,
    elementScroll,
    observeElementOffset,
    observeElementRect,
    observeWindowOffset,
    observeWindowRect,
    windowScroll,
    type PartialKeys,
    type VirtualizerOptions,
} from '@tanstack/virtual-core'
import { useLayoutEffect, useState } from '../index.ts'

export * from '@tanstack/virtual-core'

function useVirtualizerBase<TScrollElement extends Element | Window, TItemElement extends Element>(
    options: VirtualizerOptions<TScrollElement, TItemElement>,
): Virtualizer<TScrollElement, TItemElement> {
    const [, setRevision] = useState(0)
    const resolved: VirtualizerOptions<TScrollElement, TItemElement> = {
        ...options,
        onChange(instance, sync) {
            setRevision((value) => value + 1)
            options.onChange?.(instance, sync)
        },
    }
    const [instance] = useState(() => new Virtualizer(resolved))
    instance.setOptions(resolved)
    useLayoutEffect(() => instance._didMount(), [instance])
    useLayoutEffect(() => instance._willUpdate())
    return instance
}

export function useVirtualizer<TScrollElement extends Element, TItemElement extends Element>(
    options: PartialKeys<
        VirtualizerOptions<TScrollElement, TItemElement>,
        'observeElementRect' | 'observeElementOffset' | 'scrollToFn'
    >,
): Virtualizer<TScrollElement, TItemElement> {
    return useVirtualizerBase({
        observeElementRect,
        observeElementOffset,
        scrollToFn: elementScroll,
        ...options,
    })
}

export function useWindowVirtualizer<TItemElement extends Element>(
    options: PartialKeys<
        VirtualizerOptions<Window, TItemElement>,
        'getScrollElement' | 'observeElementRect' | 'observeElementOffset' | 'scrollToFn'
    >,
): Virtualizer<Window, TItemElement> {
    return useVirtualizerBase({
        getScrollElement: () => (typeof window === 'undefined' ? null : window),
        observeElementRect: observeWindowRect,
        observeElementOffset: observeWindowOffset,
        scrollToFn: windowScroll,
        initialOffset: () => (typeof window === 'undefined' ? 0 : window.scrollY),
        ...options,
    })
}
