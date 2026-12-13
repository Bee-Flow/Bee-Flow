import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import useValuePicker from './useValuePicker';
import { INPUT_CLASS, inputStyle } from '../uiBits';
import { RELATIVE_PERIODS, type ContextClause } from '../reportClauses';
import { useReportRead, type ValuesAnswer } from '../reportReads';

/**
 * The controls a filter bar adds for a screen that works as a report (spec: filter_bar, target
 * "screen"): a range of days, a relative period, and a list of the values of a field. Each one
 * reports its value; AppFilterBar turns it into a filter of the screen (reportClauses.filterFromField).
 */

type Common = { id: string; label: string; disabled: boolean; size?: string };

/** From and to day, either may stay empty (an open end). */
function DateRangeControl({ id, label, value, onChange, disabled, size }: Common & { value: { from?: string; to?: string } | undefined; onChange: (v: { from?: string; to?: string } | '') => void }) {
    const { t } = useTranslation();
    const cls = `${INPUT_CLASS} ${size === 'sm' ? 'text-xs px-2 py-1' : ''} bfa-filter_bar__control`;
    const set = (part: 'from' | 'to', day: string) => {
        const next = { ...(value ?? {}), [part]: day };
        if (!next.from) delete next.from;
        if (!next.to) delete next.to;
        onChange(next.from || next.to ? next : '');
    };
    return (
        <div className="flex items-center gap-1.5" role="group" aria-label={label}>
            <input id={id} type="date" className={cls} style={inputStyle()} value={value?.from ?? ''} max={value?.to || undefined} disabled={disabled} aria-label={t('studio_reports.filter.from', 'From')} onChange={(e) => set('from', e.target.value)} />
            <span className="text-xs text-[var(--text-muted)]" aria-hidden="true">–</span>
            <input type="date" className={cls} style={inputStyle()} value={value?.to ?? ''} min={value?.from || undefined} disabled={disabled} aria-label={t('studio_reports.filter.to', 'To')} onChange={(e) => set('to', e.target.value)} />
        </div>
    );
}

/** One period such as "last 30 days", read on the app's today by the server. */
function RelativeDateControl({ id, label, value, onChange, disabled, size }: Common & { value: string | undefined; onChange: (v: string) => void }) {
    const { t } = useTranslation();
    return (
        <select id={id} className={`${INPUT_CLASS} ${size === 'sm' ? 'text-xs px-2 py-1' : ''} bfa-filter_bar__control`} style={inputStyle()} value={value ?? ''} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.value)}>
            <option value="">{t('studio_reports.period.any', 'Any time')}</option>
            {RELATIVE_PERIODS.map((p) => <option key={p} value={p}>{t(`studio_reports.period.${p}`, p)}</option>)}
        </select>
    );
}

const SEARCH_DELAY_MS = 250;
const POPOVER = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function' ? 'manual' : undefined;

/** The panel of a dimension filter: the field's values from the server, narrowed by what was typed. */
function ValuePanel({ measure, path, others, chosen, onChange }: { measure: string; path: string; others: ContextClause[]; chosen: unknown[]; onChange: (v: unknown[]) => void }) {
    const { t } = useTranslation();
    const [typed, setTyped] = useState('');
    const [search, setSearch] = useState('');
    useEffect(() => {
        const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [typed]);
    const read = useReportRead<ValuesAnswer>({ kind: 'measureValues', measure, path, ...(search ? { search } : {}), ...(others.length ? { context: others } : {}) });
    const listed = read.data?.values ?? [];
    // What is chosen stays on the list while it is narrowed, so it can be taken off again.
    const shown = [...chosen.filter((v) => !listed.some((l) => l === v)), ...listed];
    const isChosen = (v: unknown) => chosen.some((c) => c === v);
    const toggle = (v: unknown) => onChange(isChosen(v) ? chosen.filter((c) => c !== v) : [...chosen, v]);
    const note = read.isLoading ? t('studio_reports.filter.loading', 'Loading…')
        : read.isError ? t('studio_reports.filter.values_failed', 'The values could not be loaded.')
            : shown.length === 0 ? t('studio_reports.filter.no_values', 'There are no values to choose from.')
                : read.data?.truncated ? t('studio_reports.filter.values_cut', 'The list is cut short; type to narrow it.') : null;
    return (
        <div className="flex flex-col">
            <div className="p-2 border-b border-[var(--border-default)]">
                <input type="text" maxLength={1000} className={`${INPUT_CLASS} text-xs`} style={inputStyle()} value={typed} placeholder={t('studio_reports.filter.search_values', 'Search values')} aria-label={t('studio_reports.filter.search_values', 'Search values')} onChange={(e) => setTyped(e.target.value)} />
            </div>
            <ul role="group" className="max-h-56 overflow-auto py-1" aria-label={t('studio_reports.filter.search_values', 'Search values')}>
                {shown.map((v) => (
                    <li key={typeof v + String(v)}>
                        <label className="flex items-center gap-2 px-3 py-1 text-sm cursor-pointer hover:bg-[var(--bg-tertiary)]">
                            <input type="checkbox" className="accent-[var(--app-primary)]" checked={isChosen(v)} onChange={() => toggle(v)} />
                            <span className="truncate text-[var(--text-primary)]">{String(v)}</span>
                        </label>
                    </li>
                ))}
            </ul>
            {note ? <p className="px-3 py-2 text-xs text-[var(--text-muted)]">{note}</p> : null}
            {chosen.length ? (
                <div className="border-t border-[var(--border-default)] p-1.5">
                    <button type="button" className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-1.5 py-0.5" onClick={() => onChange([])}>{t('studio_reports.filter.clear', 'Clear')}</button>
                </div>
            ) : null}
        </div>
    );
}

/**
 * The values of a field, to choose from. The list is read when it opens, under the viewer's own
 * access (a value is listed only when the viewer may read a row that holds it), narrowed by the
 * other filters of the screen.
 */
function DimensionControl({ id, label, measure, path, others, value, onChange, disabled, size }: Common & {
    measure: string; path: string; others: ContextClause[]; value: unknown[] | undefined; onChange: (v: unknown[]) => void;
}) {
    const { t } = useTranslation();
    const { anchor, popup, open, setOpen } = useValuePicker();
    const chosen = Array.isArray(value) ? value : [];
    const summary = chosen.length === 0 ? t('studio_reports.filter.all', 'All') : chosen.length === 1 ? String(chosen[0]) : t('studio_reports.filter.selected', '{count} selected', { count: chosen.length });
    return (
        <div className="relative" data-app-dimension-filter={path}>
            <button ref={anchor} type="button" id={id} className={`${INPUT_CLASS} ${size === 'sm' ? 'text-xs px-2 py-1' : ''} bfa-filter_bar__control flex items-center justify-between gap-2 text-left`} style={inputStyle()} disabled={disabled} aria-haspopup="dialog" aria-controls={open ? id + '-values' : undefined} aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}>
                <span className="truncate">{summary}</span>
                <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
            </button>
            {open && measure && path && (
                /* Keep focus inside when pressing the label or the space around a checkbox.
                   Otherwise a focusable ancestor of the preview gets focus before the click. */
                <div ref={popup} tabIndex={-1} popover={POPOVER} role="dialog" id={id + '-values'} aria-label={label} data-app-value-picker=""
                    className="fixed inset-auto z-50 m-0 w-68 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-[var(--app-radius)] border border-[var(--border-default)] bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-lg">
                    <ValuePanel measure={measure} path={path} others={others} chosen={chosen} onChange={onChange} />
                </div>
            )}
        </div>
    );
}

/** The kinds of control that filter a whole screen. */
export const REPORT_CONTROL_TYPES: readonly string[] = ['dateRange', 'relativeDate', 'dimension'];

/** One control of the filter bar that filters a screen: a range of days, a period, or the values of a field. */
export function ReportControl({ type, field, id, size, disabled, value, others, onChange }: {
    type: string;
    field: { name: string; label?: string | null; measure?: string | null; path?: string | null };
    id: string;
    size: string;
    disabled: boolean;
    value: unknown;
    others: ContextClause[];
    onChange: (value: unknown) => void;
}) {
    const label = field.label || field.name;
    const common = { id, label, size, disabled };
    if (type === 'dateRange') return <DateRangeControl {...common} value={value as { from?: string; to?: string } | undefined} onChange={onChange} />;
    if (type === 'relativeDate') return <RelativeDateControl {...common} value={value as string | undefined} onChange={onChange} />;
    return <DimensionControl {...common} measure={field.measure || ''} path={field.path || ''} others={others} value={value as unknown[] | undefined} onChange={onChange} />;
}
