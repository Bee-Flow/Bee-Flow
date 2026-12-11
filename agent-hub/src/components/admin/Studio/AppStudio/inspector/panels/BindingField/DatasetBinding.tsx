import { Database } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { INPUT_CLS } from '../kit';
import useTranslation from '@/hooks/useTranslation';
import QueryBuilder from '@/components/admin/Studio/AppStudio/bi/QueryBuilder';
import useDatasets from '@/components/admin/Studio/AppStudio/bi/useDatasets';
import type { Dataset } from '@/components/admin/Studio/AppStudio/bi/useDatasets';
import { groupByColumnName } from '@/components/admin/Studio/AppStudio/bi/aggregateExtras';
import type { BindingDraft, DatasetBindingProps } from '../BindingField.types';
import { PickValueField } from './AggregateBinding';
import { ConnectorParamField } from './ConnectorBinding';
import { useMayDo } from '@/components/admin/Studio/AppStudio/collab/buildRights';
import OwnerPart from '@/components/admin/Studio/AppStudio/collab/OwnerPart';

/**
 * The column names a saved view produces — its numbers first, then its
 * breakdowns. Mirrors the aliasing in server/appStudio/queryCompiler.js
 * (compileAggregate): an explicit `as`, else the bucketed `field_bucket`,
 * else the field name.
 */
export function datasetColumns(dataset: Dataset | null) {
    const d = dataset && typeof dataset.descriptor === 'object' ? dataset.descriptor : null;
    if (!d) return [];
    const out: string[] = [];
    const add = (name: string | null | undefined) => { if (typeof name === 'string' && name && !out.includes(name)) out.push(name); };
    for (const a of Array.isArray(d.aggregates) ? d.aggregates : []) {
        if (a && typeof a === 'object') add(a.as || (a.fn ? `${a.fn}_${a.field || 'all'}` : null));
    }
    for (const g of Array.isArray(d.groupBy) ? d.groupBy : []) {
        if (g && typeof g === 'object') add(groupByColumnName(g));
    }
    return out;
}

/** The parameters a saved view declares: `{ name, type? }` from its descriptor. */
function datasetParamDecls(dataset: Dataset | null): Array<{ name: string; type?: string }> {
    const list = dataset && dataset.descriptor && Array.isArray(dataset.descriptor.params) ? dataset.descriptor.params : [];
    return list.filter((p): p is { name: string; type?: string } => !!p && typeof p === 'object' && typeof (p as { name?: unknown }).name === 'string');
}

/** One value field per declared parameter: a literal or a formula, empty to use the default. */
function DatasetParamValues({ dataset, binding, onChange, definition, node, disabled }: Pick<DatasetBindingProps, 'binding' | 'onChange' | 'definition' | 'node' | 'disabled'> & { dataset: Dataset | null }) {
    const { t } = useTranslation();
    const decls = datasetParamDecls(dataset);
    if (!decls.length) return null;
    const params = binding.params && typeof binding.params === 'object' && !Array.isArray(binding.params) ? binding.params : {};
    const setParam = (name: string, value: unknown) => {
        const next = { ...params };
        if (value === undefined) delete next[name]; else next[name] = value;
        if (Object.keys(next).length) onChange({ ...binding, params: next });
        else {
            const { params: _gone, ...rest } = binding;
            onChange(rest);
        }
    };
    return (
        <div className="flex flex-col gap-2 rounded-md border border-[var(--border-subtle)] p-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_apps_dataset_params.binding.title', 'Parameters of this view')}</span>
            {decls.map((p) => (
                <ConnectorParamField
                    key={p.name}
                    param={{ key: p.name, type: p.type || 'text' }}
                    value={params[p.name]}
                    onChange={(v) => setParam(p.name, v)}
                    definition={definition || {}}
                    node={node || null}
                    disabled={disabled}
                />
            ))}
            <p className="text-[11px] text-[var(--text-muted)]">{t('studio_apps_dataset_params.binding.hint', 'Leave one empty to use its default, or to drop its filter when it has none.')}</p>
        </div>
    );
}

export function DatasetBinding({ binding, onChange, onBuild, appId, componentType, singleValue, disabled, definition, node }: DatasetBindingProps) {
    const { t } = useTranslation();
    const { datasets, isLoading } = useDatasets(appId);
    const [building, setBuilding] = useState(false);
    // A new view is a saved dataset, which the owner makes (collab/buildRights.ts `data_manage`); a builder picks one.
    const mayBuild = useMayDo('data_manage');
    const autoPicked = useRef<BindingDraft | null>(null);

    const selected = useMemo(
        () => datasets.find((d) => d && d.id === binding.datasetId) || null,
        [datasets, binding.datasetId],
    );
    const columns = useMemo(() => datasetColumns(selected), [selected]);

    // A view built here lands before its columns are known, so the first number
    // it produces is filled in as soon as they arrive — otherwise the tile keeps
    // rendering the whole answer. Only a binding that carries NO pick at all is
    // filled: once the field has been offered, an empty column is the user's own
    // answer. The guard is the binding OBJECT, not its id — one panel instance
    // serves every node of a type, and a fill that the parent drops must not
    // retry on the next render.
    useEffect(() => {
        if (!singleValue || disabled) return;
        if (!binding.datasetId || binding.pick || !columns.length) return;
        if (autoPicked.current === binding) return;
        autoPicked.current = binding;
        onChange({ ...binding, pick: { row: 'first', column: columns[0] } });
    }, [singleValue, disabled, binding, columns, onChange]);

    if (!appId) {
        return <p className="text-xs text-[var(--text-secondary)]">{t('studio_apps_panels.binding.open_app_use_view', 'Open the app to use a saved view.')}</p>;
    }

    // Switching to another view invalidates a column chosen from the old one.
    const selectDataset = (id: string) => onChange({ kind: 'dataset', datasetId: id || null });

    return (
        <div className="flex flex-col gap-2">
            <select
                className={INPUT_CLS}
                value={binding.datasetId || ''}
                onChange={(e) => selectDataset(e.target.value)}
                disabled={disabled}
                aria-label={t('studio_apps_panels.binding.saved_view', 'Saved view')}
            >
                <option value="">{isLoading ? t('studio_apps_panels.binding.loading_views', 'Loading saved views…') : t('studio_apps_panels.binding.pick_view', 'Pick a saved view…')}</option>
                {datasets.map((d) => <option key={d.id} value={d.id}>{d.name || d.id}</option>)}
            </select>
            {binding.datasetId ? (
                <DatasetParamValues dataset={selected} binding={binding} onChange={onChange} definition={definition} node={node} disabled={disabled} />
            ) : null}
            {singleValue && binding.datasetId ? (
                <PickValueField
                    pick={binding.pick}
                    columns={columns}
                    onChange={(pick) => onChange({ ...binding, pick })}
                    disabled={disabled}
                />
            ) : null}
            {mayBuild ? <button
                type="button"
                onClick={() => setBuilding(true)}
                disabled={disabled}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-sm font-medium border border-[var(--border-default)] bg-[var(--bg-tertiary)] text-[var(--text-primary)] hover:border-[var(--accent-primary)] disabled:opacity-50 transition-colors"
            >
                <Database className="w-4 h-4" aria-hidden="true" /> {t('studio_apps_panels.binding.build_view', 'Build a new view…')}
            </button> : <OwnerPart text={t('studio_apps_bi.query.owner_only', 'The owner of the app builds new views of its data. You can pick a saved one.')} />}
            {building ? (
                <QueryBuilder
                    open={building}
                    onClose={() => setBuilding(false)}
                    appId={appId}
                    componentType={componentType}
                    onSave={(built: { datasetId: string; }) => {
                        if (!built?.datasetId) return;
                        // onBuild lets the owning inspector land the new view and
                        // whatever it prefills (a chart's mapping) in ONE patch.
                        if (onBuild) onBuild(built); else selectDataset(built.datasetId);
                    }}
                />
            ) : null}
        </div>
    );
}
