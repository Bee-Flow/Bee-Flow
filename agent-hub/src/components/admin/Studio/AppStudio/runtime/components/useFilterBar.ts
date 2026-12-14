import { useEffect, useRef, useState } from 'react';
import { useRuntime } from '../RuntimeContext';
import { barKey, contextFor, filterFromField, type ReportFilter } from '../reportClauses';
import { useUiScope, useUiStore } from '../uiState';

export interface FilterField {
    name: string;
    label?: string | null;
    type?: string;
    options?: { value?: string; label?: string; }[];
    path?: string | null;
    measure?: string | null;
}

export type FilterValue = string | boolean | unknown[] | { from?: string; to?: string };
type FilterValues = Record<string, FilterValue>;

type ReportState = Readonly<Record<string, ReportFilter>>;

function variables(value: unknown): FilterValues {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as FilterValues : {};
}

/** Restore only this bar's controls on return to a screen. Screen filters may be set by navigation. */
function filterValues(fields: FilterField[], stored: FilterValues, report?: ReportState): FilterValues {
    const out: FilterValues = Object.create(null);
    for (const field of fields) {
        const { name, path } = field;
        const v = report && path ? report[barKey(name)]?.value : Object.hasOwn(stored, name) ? stored[name] : null;
        if (v !== undefined && v !== null && v !== '') out[name] = v as FilterValue;
    }
    return out;
}

/** Merge with other filter bars at publish time, even if a different bar changed while typing. */
function usePublishFilters(fields: FilterField[]) {
    const { scope, setVar } = useRuntime();
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const current = useRef({ scope, setVar });
    useEffect(() => { current.current = { scope, setVar }; });
    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
    return (next: FilterValues, immediate: boolean, clear: string[] = []) => {
        if (timer.current) clearTimeout(timer.current);
        const flush = () => {
            timer.current = null;
            const latest = current.current;
            const rest = { ...variables(latest.scope?.vars?.filters) };
            for (const key of clear) delete rest[key];
            for (const field of fields) delete rest[field.name];
            latest.setVar?.('filters', { ...rest, ...next });
        };
        if (immediate) flush();
        else timer.current = setTimeout(flush, 300);
    };
}

function changed(values: FilterValues, name: string, value: FilterValue) {
    const empty = value === '' || value == null || (Array.isArray(value) && !value.length);
    const next = { ...values, [name]: value };
    if (empty) delete next[name];
    return next;
}

function reportKey(target: string | undefined, disabled: boolean, screenId: unknown) {
    return target === 'screen' && !disabled && typeof screenId === 'string' ? screenId : '';
}

export function useFilterBar(id: string, fields: FilterField[], target?: string) {
    const { scope, mode } = useRuntime();
    const disabled = mode === 'edit';
    const screen = reportKey(target, disabled, scope?.screen?.id);
    const ui = useUiStore();
    const report = useUiScope(!!screen)?.filters[screen] ?? {};
    const [local, setLocal] = useState(() => disabled ? {} : filterValues(fields, variables(scope?.vars?.filters)));
    const values: FilterValues = screen ? filterValues(fields, local, report) : local;
    const publish = usePublishFilters(fields);
    const commit = (name: string, value: FilterValue, immediate = false) => {
        const next = changed(values, name, value);
        setLocal(next);
        publish(next, immediate);
        if (!screen) return;
        const field = fields.find((f) => f.name === name);
        const filter = field && filterFromField(field, next[name], id);
        if (filter) ui.setReportFilter(screen, filter);
        else ui.clearReportFilter(screen, barKey(name));
    };
    const othersOf = (name: string) => {
        const { [barKey(name)]: _own, ...others } = report;
        return contextFor(others, null);
    };
    const clearAll = () => {
        if (screen) ui.clearReport(screen);
        setLocal({});
        publish({}, true, Object.keys(report).filter((key) => key.startsWith('bar:')).map((key) => key.slice(4)));
    };
    const dirty = !disabled && (Object.keys(values).length > 0 || Object.keys(report).length > 0 || ui.hasDrill(screen));
    return { values, commit, disabled, clearAll, dirty, othersOf };
}
