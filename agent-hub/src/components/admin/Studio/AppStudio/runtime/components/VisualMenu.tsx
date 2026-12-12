import { useEffect, useRef } from 'react';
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
        const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
        document.addEventListener('mousedown', away);
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', onKey); };
    }, [onClose]);
    useEffect(() => {
        const el = box.current;
        if (!el) return;
        // Placed where the bar was clicked (a position is a measure, not a style of the app).
        el.style.left = `${Math.max(0, x)}px`;
        el.style.top = `${Math.max(0, y)}px`;
        el.querySelector<HTMLButtonElement>('button')?.focus();
    }, [x, y]);
    if (items.length === 0) return null;
    return (
        <div ref={box} role="menu" aria-label={t('studio_reports.menu.label', 'This number')} data-app-visual-menu="" className="absolute z-30 w-64 rounded-[var(--app-radius)] border border-[var(--border-default)] bg-[var(--bg-primary)] py-1 shadow-lg">
            <p className="truncate px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]">{title}</p>
            {items.map((item) => (
                <button key={item.id} type="button" role="menuitem" className="block w-full px-3 py-1.5 text-left text-sm text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]" onClick={() => { onClose(); item.run(); }}>
                    {item.label}
                </button>
            ))}
        </div>
    );
}
