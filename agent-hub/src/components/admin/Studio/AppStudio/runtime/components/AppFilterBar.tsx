import './reportFilters.css';
import { Search } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useFilterBar, type FilterField, type FilterValue } from './useFilterBar';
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

export default function AppFilterBar({ node }: NodeProps<{ fields?: FilterField[]; target?: string; }>) {
    const { t } = useTranslation();
    const fields = (Array.isArray(node.props?.fields) ? node.props.fields : [])
        .filter((f: FilterField) => f && typeof f.name === 'string' && f.name);
    const { values, commit, disabled, clearAll, dirty, othersOf } = useFilterBar(node.id, fields, node.props?.target);
    if (!fields.length) return <EmptyText text={t('studio_apps_runtime.filter_bar.empty', 'No filters configured yet.')} />;

    const size = node.style?.size || 'md';
    const ctlCls = `${INPUT_CLASS} ${size === 'sm' ? 'text-xs px-2 py-1' : ''}`;

    return (
        <div className="flex flex-wrap items-end gap-3 bfa-filter_bar__root" data-app-filterbar="true" data-report-fields={fields.some((f) => f.path) || undefined}>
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
                    <div key={name} className="flex flex-col gap-1 min-w-0 bfa-filter_bar__field" data-app-filter={name} data-report-control={field.path ? type : undefined}>
                        {label && type !== 'toggle' ? (
                            <label htmlFor={id} className="text-xs font-medium text-[var(--text-secondary)] bfa-filter_bar__label">
                                {label}
                            </label>
                        ) : null}
                        {control}
                    </div>
                );
            })}
            {dirty ? (
                <button type="button" className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-1.5 py-1.5 self-end bfa-filter_bar__clear" onClick={clearAll}>
                    {t('studio_reports.filter.clear_all', 'Clear filters')}
                </button>
            ) : null}
        </div>
    );
}
