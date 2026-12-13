import { useEffect, useLayoutEffect, useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';

/**
 * The menu of one bar, point or slice of a visual of a report: what a person can do with the
 * number they clicked. An item that does not apply is not offered.
 */

export interface VisualMenuItem {
    id: string;
    label: string;
    run: () => void;
}

export default function VisualMenu({ title, items, x, y, onClose }: { title: string; items: VisualMenuItem[]; x: number; y: number; onClose: () => void }) {
    const { t } = useTranslation();
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) onClose(); };
        document.addEventListener('mousedown', away);
        return () => document.removeEventListener('mousedown', away);
    }, [onClose]);
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const previous = document.activeElement;
        const fit = () => {
            const parent = el.offsetParent ?? el.parentElement;
            if (!parent) return;
            const rect = parent.getBoundingClientRect();
            const space = Math.min(parent.clientWidth, window.innerWidth - rect.left);
            el.style.left = Math.max(0, Math.min(x, space - el.offsetWidth)) + 'px';
            const bottom = Math.min(parent.clientHeight, window.innerHeight - rect.top);
            el.style.top = Math.max(0, Math.min(y, bottom - el.offsetHeight)) + 'px';
        };
        fit();
        window.addEventListener('resize', fit);
        el.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
        return () => {
            window.removeEventListener('resize', fit);
            if (previous instanceof HTMLElement && el.contains(document.activeElement)) previous.focus({ preventScroll: true });
        };
    }, [x, y]);
    if (items.length === 0) return null;
    return (
        <div ref={box} role="menu" tabIndex={-1} aria-label={t('studio_reports.menu.label', 'This number')} data-app-visual-menu="" onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
            e.preventDefault();
            const buttons = Array.from(e.currentTarget.querySelectorAll('button'));
            const next = buttons.indexOf(e.target as HTMLButtonElement) + (e.key === 'ArrowUp' ? -1 : 1);
            const index = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (next + buttons.length) % buttons.length;
            buttons[index]?.focus();
        }} onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) onClose(); }}
        className="absolute z-30 w-64 max-w-full max-h-[min(70vh,100%)] overflow-y-auto rounded-[var(--app-radius)] border border-[var(--border-default)] bg-[var(--bg-primary)] py-1 shadow-lg">
            <p className="truncate px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]">{title}</p>
            {items.map((item) => (
                <button key={item.id} type="button" role="menuitem" className="block w-full px-3 py-1.5 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]" onClick={() => { onClose(); item.run(); }}>
                    {item.label}
                </button>
            ))}
        </div>
    );
}
