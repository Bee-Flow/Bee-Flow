import { ChevronDown, X } from 'lucide-react';
import { useMemo, useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

/**
 * A date as the interface language writes it ("5 dec", "Dec 5"), with the
 * browser's calendar behind it. The native date field alone shows the
 * browser's own format (mm/dd/yyyy for many), whatever language Bee Flow is in.
 */
export default function TaskDateField({ id, label, value, onChange, disabled, danger = false, min, max, emptyText }: {
    id: string; label: string; value: string; onChange: (value: string) => void; disabled: boolean; danger?: boolean; min?: string; max?: string; emptyText: string;
}) {
    const { t, locale } = useTranslation();
    const input = useRef<HTMLInputElement>(null);
    const shown = useMemo(() => {
        if (!value) return '';
        const date = new Date(`${value}T00:00:00`);
        return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
    }, [value, locale]);
    const open = () => {
        const el = input.current;
        if (!el) return;
        try { el.showPicker(); } catch { el.focus(); }
    };
    return (
        <span className="relative inline-flex min-w-0 items-center" data-testid={`${id}-field`}>
            <button type="button" onClick={open} disabled={disabled} aria-label={`${label}: ${shown || emptyText}`}
                className={cx('inline-flex h-8 min-w-0 items-center gap-1 rounded-[var(--ui-radius-md)] px-2 hover:bg-[var(--ui-bg-subtle)] disabled:hover:bg-transparent', TEXT_SM, FOCUS_RING,
                    danger ? 'font-medium text-[var(--ui-danger)]' : value ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]')}>
                <span className="truncate">{shown ? t('project_work.tasks.date_value', '{label} {date}', { label, date: shown }) : emptyText}</span>
                {!disabled && <ChevronDown className="size-3.5 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />}
            </button>
            {/* The calendar itself: kept out of sight, opened by the button, still a labelled field for a keyboard. */}
            <input ref={input} id={id} type="date" value={value} min={min} max={max} disabled={disabled} tabIndex={-1} aria-label={label}
                onChange={e => onChange(e.target.value)} className="pointer-events-none absolute bottom-0 left-0 h-0 w-0 opacity-0" />
            {value && !disabled && (
                <button type="button" onClick={() => onChange('')} aria-label={t('project_work.tasks.date_clear', 'Clear: {label}', { label })} title={t('project_work.tasks.date_clear', 'Clear: {label}', { label })}
                    className={cx('grid size-6 shrink-0 place-items-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING)}>
                    <X className="size-3.5" aria-hidden="true" />
                </button>
            )}
        </span>
    );
}
