import { useLayoutEffect, useRef, useState } from 'react';

/** Position in the browser's top layer. The panel inherits the app theme, even in a scaled preview. */
function position(anchor: HTMLElement, panel: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const up = below < 240 && below < above;
    const right = window.innerWidth - panel.offsetWidth - 8;
    panel.style.left = Math.max(8, Math.min(rect.left, right)) + 'px';
    panel.style.maxHeight = Math.max(100, up ? above : below) + 'px';
    panel.style.top = up ? 'auto' : rect.bottom + 5 + 'px';
    panel.style.bottom = up ? window.innerHeight - rect.top + 5 + 'px' : 'auto';
}

export default function useValuePicker() {
    const [open, setOpen] = useState(false);
    const anchor = useRef<HTMLButtonElement>(null);
    const popup = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const button = anchor.current;
        const panel = popup.current;
        if (!open || !button || !panel) return;
        panel.showPopover?.();
        const align = () => position(button, panel);
        align();
        panel.querySelector('input')?.focus({ preventScroll: true });
        const outside = (e: Event) => {
            if (!panel.contains(e.target as Node) && !button.contains(e.target as Node)) setOpen(false);
        };
        const key = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            button.focus();
        };
        document.addEventListener('keydown', key, true);
        document.addEventListener('pointerdown', outside);
        document.addEventListener('focusin', outside);
        window.addEventListener('resize', align);
        window.addEventListener('scroll', align, true);
        return () => {
            document.removeEventListener('keydown', key, true);
            document.removeEventListener('pointerdown', outside);
            document.removeEventListener('focusin', outside);
            window.removeEventListener('resize', align);
            window.removeEventListener('scroll', align, true);
            if (panel.isConnected) panel.hidePopover?.();
        };
    }, [open]);
    return { open, setOpen, anchor, popup };
}
