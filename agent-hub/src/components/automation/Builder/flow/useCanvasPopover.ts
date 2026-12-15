import { useEffect, useId, useRef, useState } from 'react';

/** Canvas shortcuts must leave an open panel alone. Escape gives focus back to its button. */
export function useCanvasPopover() {
    const [open, setOpen] = useState(false);
    const id = useId();
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
    useEffect(() => {
        if (!open) return;
        const dismiss = (e: globalThis.KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            close();
        };
        document.addEventListener('keydown', dismiss, true);
        const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('focusin', outside, true);
        return () => {
            document.removeEventListener('keydown', dismiss, true);
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('focusin', outside, true);
        };
    }, [open]);
    return { open, setOpen, root, trigger, id, close };
}
