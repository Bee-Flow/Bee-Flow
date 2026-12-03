import { useCallback, useEffect, useState } from 'react';

/** Inner size of an element, kept current by ResizeObserver (debounced). 0 x 0 until measured. */
export function useElementSize(): [{ w: number; h: number }, (el: HTMLElement | null) => void] {
    const [el, setEl] = useState<HTMLElement | null>(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    useEffect(() => {
        if (!el) return undefined;
        const read = () => setSize((prev) => (prev.w === el.clientWidth && prev.h === el.clientHeight ? prev : { w: el.clientWidth, h: el.clientHeight }));
        read();
        if (typeof ResizeObserver === 'undefined') return undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const ro = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(read, 60); });
        ro.observe(el);
        return () => { clearTimeout(timer); ro.disconnect(); };
    }, [el]);
    return [size, useCallback((node: HTMLElement | null) => setEl(node), [])];
}
