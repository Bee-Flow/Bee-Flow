import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useRuntime } from '../RuntimeContext';
import { barKey, contextFor, filterFromField, type ReportFilter } from '../reportClauses';
import { clearReportFilter, getUiSnapshot, setReportFilter } from '../uiState';
import { EmptyText, INPUT_CLASS, inputStyle } from '../uiBits';
import type { NodeProps } from './appNode.types';
import { REPORT_CONTROL_TYPES, ReportControl } from './ReportFilterControls';

/**
 * App Studio runtime — 'filter_bar'. Spec: server/appStudio/componentSpecs.js.
 *
 * A row of filter controls. A change publishes the WHOLE filters object as
 * the shared runtime variable `filters` (runtime.setVar('filters', {...})), so
 * formulas — most importantly records-binding filter values — read
 * `vars.filters.<name>`. When the surface hasn't wired setVar into the
 * RuntimeContext yet, the default no-op applies and the bar degrades
 * gracefully to purely local state (controls still work, nothing observes
 * them). Unset/empty controls are OMITTED from the object so formulas can use
 * `vars.filters.q == null` for "no filter".
 *
 * Typing publishes on a TRAILING DEBOUNCE: a filters change moves every bound
 * component's data cache key, so publishing per keystroke means one server
 * query per character. Discrete controls (select/toggle/date) can't storm and
 * publish at once — which also flushes any text still waiting.
 *
 * With `target: 'screen'` the bar is also the filter of a report: each control that names a `path`
 * becomes a filter of the whole screen (`ui.filters.<screen>`, reportClauses.ts), which every number,
 * chart and table of the screen that reads measures follows when it can. `vars.filters` is written
 * either way, so a formula that reads it keeps working.
 */

const noop = () => {};
const PUBLISH_DEBOUNCE_MS = 300;

interface FilterField {
    name: string;
    label?: string | null;
    type?: string;
    options?: { value?: string; label?: string; }[];
    path?: string | null;
    measure?: string | null;
}

type FilterValue = string | boolean | unknown[] | { from?: string; to?: string };
type FilterValues = Record<string, FilterValue>;

/** What the bar held when it mounted: the filters of the screen its controls set earlier (a screen keeps them while another is open, and a drill-through hands them over). */
function heldValues(screenId: string | null, names: readonly string[]): FilterValues {
    const held = screenId ? getUiSnapshot().filters[screenId] : undefined;
    const out: FilterValues = {};
    for (const name of names) {
        const f = held?.[barKey(name)];
        if (f) out[name] = f.value as FilterValue;
    }
    return out;
}

export default function AppFilterBar({ node }: NodeProps<{ fields?: FilterField[]; target?: string; }>) {
    const { t } = useTranslation();
    const runtime = useRuntime();
    const setVar = typeof runtime.setVar === 'function' ? runtime.setVar : noop;
    const disabled = runtime.mode === 'edit';
    const fields = (Array.isArray(node.props?.fields) ? node.props.fields : [])
        .filter((f: FilterField) => f && typeof f.name === 'string' && f.name);

    const forScreen = node.props?.target === 'screen' && runtime.mode !== 'edit';
    const screenId = typeof runtime.scope?.screen?.id === 'string' ? runtime.scope.screen.id : null;
    const [values, setValues] = useState<FilterValues>(() => (forScreen ? heldValues(screenId, fields.map((f: FilterField) => f.name)) : {}));
    const timerRef = useRef<NodeJS.Timeout>(null);
    const pendingRef = useRef<FilterValues>(null);
    // Read at fire time: setVar's identity changes with the runtime value.
    const setVarRef = useRef(setVar);
    useEffect(() => { setVarRef.current = setVar; });
    useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

    if (fields.length === 0) return <EmptyText text={t('studio_apps_runtime.filter_bar.empty', 'No filters configured yet.')} />;

    const publish = (next: FilterValues, immediate: boolean) => {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        if (immediate) { setVarRef.current('filters', next); return; }
        pendingRef.current = next;
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            setVarRef.current('filters', pendingRef.current);
        }, PUBLISH_DEBOUNCE_MS);
    };

    const commit = (name: string, value: FilterValue, immediate: boolean = false) => {
        const next = { ...values };
        const empty = value === '' || value === null || value === undefined || (Array.isArray(value) && value.length === 0);
        if (empty) delete next[name];
        else next[name] = value;
        setValues(next);
        publish(next, immediate);
        const field = fields.find((f: FilterField) => f.name === name);
        if (forScreen && screenId && field) {
            const filter = filterFromField(field, empty ? null : value, node.id);
            if (filter) setReportFilter(screenId, filter);
            else clearReportFilter(screenId, barKey(name));
        }
    };
    // The other filters of the screen, for a list of values that narrows as they do.
    const othersOf = (name: string) => {
        const held = screenId ? getUiSnapshot().filters[screenId] : undefined;
        const rest: Record<string, ReportFilter> = {};
        for (const [k, f] of Object.entries(held ?? {})) if (k !== barKey(name)) rest[k] = f;
        return contextFor(rest, null);
    };
    const clearAll = () => {
        for (const f of fields) clearReportFilter(screenId ?? '', barKey(f.name));
        setValues({});
        publish({}, true);
    };

    const size = node.style?.size || 'md';
    const ctlCls = `${INPUT_CLASS} ${size === 'sm' ? 'text-xs px-2 py-1' : ''}`;

    return (
        <div className="flex flex-wrap items-end gap-3 bfa-filter_bar__root" data-app-filterbar="true">
            {fields.map((field) => {
                const { name, label = null, type = 'search', options = [] } = field;
                const value = values[name] as string;
                const id = `${node.id}-flt-${name}`;
                const control = REPORT_CONTROL_TYPES.includes(type) ? (
                    <ReportControl type={type} field={field} id={id} size={size} disabled={disabled} value={values[name]} others={othersOf(name)} onChange={(v) => commit(name, v as FilterValue, true)} />
                ) : (() => {
                    switch (type) {
                        case 'select':
                            return (
                                <select
                                    id={id}
                                    className={`${ctlCls} bfa-filter_bar__control`}
                                    style={inputStyle()}
                                    value={value ?? ''}
                                    onChange={(e) => commit(name, e.target.value, true)}
                                    disabled={disabled}
                                    aria-label={label || name}
                                >
                                    <option value="">{t('studio_apps_runtime.filter_bar.all', 'All')}</option>
                                    {(Array.isArray(options) ? options : []).map((o, i) => (
                                        <option key={i} value={o?.value ?? ''}>{o?.label || o?.value}</option>
                                    ))}
                                </select>
                            );
                        case 'toggle':
                            return (
                                <label className="inline-flex items-center gap-2 text-sm cursor-pointer py-1.5" htmlFor={id}>
                                    <input
                                        id={id}
                                        type="checkbox"
                                        checked={!!value}
                                        onChange={(e) => commit(name, e.target.checked ? true : '', true)}
                                        disabled={disabled}
                                        className="accent-[var(--app-primary)] bfa-filter_bar__control"
                                    />
                                    <span className="text-[var(--text-primary)]">{label || name}</span>
                                </label>
                            );
                        case 'date':
                            return (
                                <input
                                    id={id}
                                    type="date"
                                    className={`${ctlCls} bfa-filter_bar__control`}
                                    style={inputStyle()}
                                    value={value ?? ''}
                                    onChange={(e) => commit(name, e.target.value, true)}
                                    disabled={disabled}
                                    aria-label={label || name}
                                />
                            );
                        case 'search':
                        default:
                            return (
                                <div className="relative">
                                    <Search
                                        className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                                        aria-hidden="true"
                                    />
                                    <input
                                        id={id}
                                        type="text"
                                        className={`${ctlCls} pl-8 bfa-filter_bar__control`}
                                        style={inputStyle()}
                                        value={value ?? ''}
                                        onChange={(e) => commit(name, e.target.value)}
                                        placeholder={label || t('studio_apps_runtime.filter_bar.search', 'Search…')}
                                        disabled={disabled}
                                        aria-label={label || name}
                                    />
                                </div>
                            );
                    }
                })();

                return (
                    <div key={name} className="flex flex-col gap-1 min-w-0 bfa-filter_bar__field" data-app-filter={name}>
                        {label && type !== 'toggle' ? (
                            <label htmlFor={id} className="text-xs font-medium text-[var(--text-secondary)] bfa-filter_bar__label">
                                {label}
                            </label>
                        ) : null}
                        {control}
                    </div>
                );
            })}
            {forScreen && Object.keys(values).length ? (
                <button type="button" className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-1.5 py-1.5 self-end bfa-filter_bar__clear" onClick={clearAll}>
                    {t('studio_reports.filter.clear_all', 'Clear filters')}
                </button>
            ) : null}
        </div>
    );
}
