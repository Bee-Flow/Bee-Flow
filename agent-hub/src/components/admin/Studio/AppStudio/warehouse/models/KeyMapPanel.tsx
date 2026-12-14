/**
 * One table of things from several sources, on the right: customers in the bookkeeping and in the CRM
 * become one table with one row per real customer. Per source the person picks its table, the column
 * that identifies the thing there and a label; the first source names the columns of the thing, every
 * other source says which of its columns fills each. Keys match as they are or cleaned of spaces and
 * case, and a source can go through a mapping table the person fills. The numbers come first: how many
 * things, how many in more than one source, how many only in each, how many rows have no key. One
 * primary button: Make the table. It is an ordinary recipe the query editor shows step by step.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { modelPlanApi } from '@/api/studioWarehouseModelPlan';
import type { KeyMapInput, ModelPlanApi } from '@/api/studioWarehouseModelPlan';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Select, TextField } from '@/ui/fields';
import Labeled from '../Labeled';
import { ColumnChecks } from '../query/settings/parts';
import { refusalText } from '../sourcesModel';
import { useModelChange } from './modelTableQueries';
import { canAddSource, filledBy, firstDraft, inputOfKeyMap, sourceOn, type KeyMapDraft, type KeyMapSourceDraft, type KeyMapTable } from './keyMapModel';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';
const LINE = 'text-sm text-[var(--text-primary)]';

export interface KeyMapPanelProps {
    appId: string;
    /** The tables a source or a mapping table can be. */
    tables: KeyMapTable[];
    disabled?: boolean;
    onClose: () => void;
    onMade: (tableId: string) => void;
    /** Injectable for tests. */
    api?: ModelPlanApi;
}

function usePreview(api: ModelPlanApi, appId: string, input: KeyMapInput | null) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: ['studio-warehouse-models', appId, 'key-map', JSON.stringify(input)],
        queryFn: () => api.keyMapPreview(appId, input as KeyMapInput),
        enabled: attached && !!appId && input !== null,
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        retry: false,
    }, client);
}

interface ColumnSelectProps { fields: KeyMapTable['fields']; value: string; onChange: (v: string) => void; label: string; disabled: boolean; empty?: string }

function ColumnSelect({ fields, value, onChange, label, disabled, empty }: ColumnSelectProps) {
    return (
        <Select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
            {empty !== undefined ? <option value="">{empty}</option> : null}
            {fields.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
        </Select>
    );
}

interface MapProps { s: KeyMapSourceDraft; tables: KeyMapTable[]; disabled: boolean; t: T; set: (s: KeyMapSourceDraft) => void }

/** The mapping table of a source, and its two columns once one is picked. */
function MapColumns({ s, tables, disabled, t, set }: MapProps) {
    const mapTable = tables.find((x) => x.id === s.map?.table);
    const map = s.map;
    return (
        <div className="flex flex-wrap items-center gap-2">
            <span className={MUTED}>{t('studio_model.km.map', 'Through a mapping table')}</span>
            <Select aria-label={t('studio_model.km.map', 'Through a mapping table')} value={map?.table ?? ''} disabled={disabled} onChange={(e) => set({ ...s, map: e.target.value ? { table: e.target.value, from: '', to: '' } : null })}>
                <option value="">{t('studio_model.km.no_map', 'none')}</option>
                {tables.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
            {map && mapTable ? <ColumnSelect fields={mapTable.fields} value={map.from} onChange={(from) => set({ ...s, map: { ...map, from } })} label={t('studio_model.km.map_from', 'Column with the key of {label}', { label: s.label })} disabled={disabled} empty="" /> : null}
            {map && mapTable ? <ColumnSelect fields={mapTable.fields} value={map.to} onChange={(to) => set({ ...s, map: { ...map, to } })} label={t('studio_model.km.map_to', 'Column with the key it belongs to')} disabled={disabled} empty="" /> : null}
        </div>
    );
}

interface SourceProps { i: number; s: KeyMapSourceDraft; d: KeyMapDraft; tables: KeyMapTable[]; disabled: boolean; t: T; set: (s: KeyMapSourceDraft) => void }

function SourceBlock({ i, s, d, tables, disabled, t, set }: SourceProps) {
    const table = tables.find((x) => x.id === s.table);
    const fields = table?.fields ?? [];
    return (
        <fieldset className="flex flex-col gap-2 rounded-lg border p-3 border-[var(--border-default)]" data-testid="key-map-source">
            <legend className="px-1 text-xs text-[var(--text-secondary)]">{t('studio_model.km.source', 'Source {n}', { n: i + 1 })}</legend>
            <div className="flex flex-wrap gap-2">
                <Select aria-label={t('studio_model.km.table', 'Table of source {n}', { n: i + 1 })} value={s.table} disabled={disabled} onChange={(e) => set(sourceOn(tables.find((x) => x.id === e.target.value)))}>
                    {tables.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
                <TextField aria-label={t('studio_model.km.label', 'Label of source {n}', { n: i + 1 })} value={s.label} disabled={disabled} onChange={(e) => set({ ...s, label: e.target.value })} />
            </div>
            <Labeled label={t('studio_model.km.key', 'Identified by')}>
                {() => <ColumnSelect fields={fields} value={s.key} onChange={(key) => set({ ...s, key })} label={t('studio_model.km.key', 'Identified by')} disabled={disabled} />}
            </Labeled>
            {i > 0 ? d.columns.map((c) => (
                <label key={c} className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-primary)]">
                    <span className="min-w-[6rem]">{c}</span>
                    <ColumnSelect fields={fields} value={filledBy(s, c, table)} onChange={(v) => set({ ...s, columns: { ...s.columns, [c]: v } })} label={t('studio_model.km.fills', '{column} comes from', { column: c })} disabled={disabled} empty={t('studio_model.km.empty', 'stays empty')} />
                </label>
            )) : null}
            {i > 0 ? <MapColumns s={s} tables={tables} disabled={disabled} t={t} set={set} /> : null}
        </fieldset>
    );
}

function Numbers({ q, format, t }: { q: ReturnType<typeof usePreview>; format: (n: number) => string; t: T }) {
    if (q.error) return <p className="text-xs text-[var(--text-secondary)]" role="alert">{refusalText(q.error, t)}</p>;
    const p = q.data;
    if (!p) return <p className={MUTED}>{t('studio_model.km.incomplete', 'Pick a table, a key and a label for every source, and a name.')}</p>;
    if (p.errors.length) return <p className="text-xs text-[var(--text-secondary)]" role="status">{p.errors.join(' ')}</p>;
    return (
        <div className="flex flex-col gap-1" aria-live="polite" data-testid="key-map-numbers">
            <p className={LINE}>{t('studio_model.km.things', '{n} rows in the new table; {several} are in more than one source', { n: format(p.things), several: format(p.inSeveral) })}</p>
            {p.sources.map((s) => <p key={s.label} className={MUTED}>{t('studio_model.km.only', 'Only in {label}: {n}', { label: s.label, n: format(s.only) })}</p>)}
            {p.unknownRows ? <p className={MUTED}>{t('studio_model.km.unknown', '{n} rows have no key: they go under the Unknown row.', { n: format(p.unknownRows) })}</p> : null}
            {p.capped ? <p className={MUTED}>{t('studio_split.capped', 'Counted over the first {n} rows.', { n: format(p.cap) })}</p> : null}
        </div>
    );
}

export default function KeyMapPanel({ appId, tables, disabled = false, onClose, onMade, api = modelPlanApi }: KeyMapPanelProps) {
    const { t, resolvedLocale } = useTranslation();
    const format = useMemo(() => { const f = new Intl.NumberFormat(resolvedLocale); return (n: number) => f.format(n); }, [resolvedLocale]);
    const [d, setD] = useState<KeyMapDraft>(() => firstDraft(tables, t('studio_model.km.unknown_default', 'Unknown')));
    const input = inputOfKeyMap(d, tables);
    const q = usePreview(api, appId, input);
    const make = useModelChange(appId, () => api.keyMap(appId, input as KeyMapInput));
    const send = () => make.mutate(undefined, {
        onSuccess: (r) => { toast.success(t('studio_split.done', '"{name}" is made; it is filled in a moment.', { name: d.name })); onMade(r.tableId); },
        onError: (e) => toast.error(refusalText(e, t)),
    });
    const setSource = (i: number) => (s: KeyMapSourceDraft) => setD((x) => ({ ...x, sources: x.sources.map((y, j) => (j === i ? s : y)), ...(i === 0 && s.table !== x.sources[0].table ? { columns: [] } : {}) }));
    const firstFields = (tables.find((x) => x.id === d.sources[0]?.table)?.fields ?? []).filter((f) => f.key !== d.sources[0]?.key);
    return (
        <Drawer open modal={false} onClose={onClose} title={t('studio_model.km.title', 'One table from several sources')} footer={(
            <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={disabled || !input || !!q.data?.errors.length} busy={make.isPending} onClick={send}>{t('studio_model.km.make', 'Make the table')}</Button>
                <Button size="sm" variant="ghost" onClick={onClose}>{t('studio_split.cancel', 'Cancel')}</Button>
            </div>
        )}>
            <div className="flex flex-col gap-3 p-4" data-testid="key-map-panel">
                <Labeled label={t('studio_split.name', 'Name')}>
                    {(id) => <TextField id={id} value={d.name} disabled={disabled} onChange={(e) => setD({ ...d, name: e.target.value })} />}
                </Labeled>
                {d.sources.map((s, i) => <SourceBlock key={i} i={i} s={s} d={d} tables={tables} disabled={disabled} t={t} set={setSource(i)} />)}
                {canAddSource(d) ? <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setD({ ...d, sources: [...d.sources, sourceOn(tables[d.sources.length % tables.length])] })}>{t('studio_model.km.add', 'Add a source')}</Button> : null}
                <ColumnChecks label={t('studio_model.km.columns', 'Columns of the table, from the first source')} value={d.columns} columns={firstFields} disabled={disabled} onChange={(columns) => setD({ ...d, columns })} />
                <fieldset className="flex flex-col gap-1">
                    <legend className="mb-1 text-xs text-[var(--text-secondary)]">{t('studio_model.km.match', 'Two rows are the same thing when their keys are')}</legend>
                    {(['clean', 'same'] as const).map((m) => (
                        <label key={m} className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                            <input type="radio" name="key-map-match" checked={d.match === m} disabled={disabled} onChange={() => setD({ ...d, match: m })} />
                            {m === 'clean' ? t('studio_model.km.clean', 'the same after spaces and capitals are ignored') : t('studio_model.km.same', 'exactly the same')}
                        </label>
                    ))}
                </fieldset>
                <Numbers q={q} format={format} t={t} />
                <p className={MUTED}>{t('studio_model.km.wins', 'Where sources disagree, the first source in the list wins. The column from_source says where the values come from.')}</p>
            </div>
        </Drawer>
    );
}
