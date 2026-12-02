import { useEffect, useState, type RefObject } from 'react';

/**
 * Whether the element has come near the screen (once true, it stays true), so a picture that costs a request is
 * fetched only when someone can see it. Without an IntersectionObserver it never comes near.
 */
export default function useNearScreen(ref: RefObject<HTMLElement | null>, margin = '200px'): boolean {
    const [near, setNear] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (!el || near || typeof IntersectionObserver === 'undefined') return undefined;
        const observer = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) setNear(true);
        }, { rootMargin: margin });
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref, near, margin]);
    return near;
}
