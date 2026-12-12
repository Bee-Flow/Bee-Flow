/**
 * "Split into its own table", on the right: a group of columns that repeats on every row becomes a
 * table of things (one row per customer). The person picks the column that identifies one thing, the
 * columns that go with it, which value counts when rows disagree, what the rows without a key are
 * called, and whether the original keeps the moved columns. The numbers come from the data before
 * anything is made: how many rows the new table gets, how many repeats collapse, how many keys have
 * rows that disagree (with a few of them, unless the key is personal data) and how many rows have no
 * key. One primary button: Split.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { fieldsInUseOf } from '@/api/studioWarehouseModels';
import type { ImpactItem, ModelTableView } from '@/api/studioWarehouseModels';
import { splitApi } from '@/api/studioWarehouseSplit';
import type { SplitApi, SplitPreview, SplitRule } from '@/api/studioWarehouseSplit';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Checkbox, Select, TextField } from '@/ui/fields';
import Labeled from '../Labeled';
import { ImpactConfirm } from '../map/ImpactList';
import { ColumnChecks } from '../query/settings/parts';
import { refusalText } from '../sourcesModel';
import { useModelChange } from './modelTableQueries';
import { draftOf, inputOf, orderColumns, shapeOf, withKey, type SplitDraft } from './splitModel';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';
const LINE = 'text-sm text-[var(--text-primary)]';

export interface SplitPanelProps {
    appId: string;
    table: ModelTableView;
    /** The columns selected when the panel opened: the first is the proposed key. */
    selected?: string[];
    disabled?: boolean;
    onClose: () => void;
    /** Injectable for tests. */
    api?: SplitApi;
}

/** The counts of a split, read again (the last answer kept) while the choices change. */
function useSplitPreview(api: SplitApi, appId: string, tableId: string, d: SplitDraft) {
    const { client, attached } = useOptionalQueryClient();
    const shape = shapeOf(d);
    return useQuery({
        queryKey: ['studio-warehouse-models', appId, 'split', tableId, JSON.stringify(shape)],
        queryFn: () => api.preview(appId, tableId, shape as NonNullable<typeof shape>),
        enabled: attached && !!appId && shape !== null,
        placeholderData: keepPreviousData,
        staleTime: 30_000,
        retry: false,
    }, client);
}

function Numbers({ p, d, format, t }: { p: SplitPreview; d: SplitDraft; format: (n: number) => string; t: T }) {
    return (
        <div className="flex flex-wrap gap-6" data-testid="split-numbers">
            <p className="flex flex-col"><span className="text-lg font-medium text-[var(--text-primary)]">{format(p.newRows)}</span><span className={MUTED}>{t('studio_split.new_rows', 'rows in {name}', { name: d.name || t('studio_split.new_table', 'the new table') })}</span></p>
            <p className="flex flex-col"><span className="text-lg font-medium text-[var(--text-primary)]">{format(p.collapsed)}</span><span className={MUTED}>{t('studio_split.collapsed', 'repeats collapse')}</span></p>
        </div>
    );
}

function Disagree({ p, d, format, t }: { p: SplitPreview; d: SplitDraft; format: (n: number) => string; t: T }) {
    if (!p.disagree) return <p className={MUTED}>{t('studio_split.agree', 'Every {key} has the same values in all its rows.', { key: d.key })}</p>;
    const per = p.columns.filter((c) => c.disagree > 0).map((c) => t('studio_split.disagree_column', '{n} have more than one {column}', { n: format(c.disagree), column: c.key }));
    return (
        <div className="flex flex-col gap-1" data-testid="split-disagree">
            <p className={LINE}>{t('studio_split.disagree', '{n} values of {key} have rows that disagree: {per}.', { n: format(p.disagree), key: d.key, per: per.join('; ') })}</p>
            {p.examplesHidden
                ? <p className={MUTED}>{t('studio_split.examples_hidden', '{key} is personal data: only the counts are shown.', { key: d.key })}</p>
                : p.examples?.length ? <p className={MUTED}>{t('studio_split.examples', 'For example: {keys}', { keys: p.examples.map((k) => k.join(' / ')).join(', ') })}</p> : null}
        </div>
    );
}

function RuleChoice({ d, set, fields, disabled, t }: { d: SplitDraft; set: (patch: Partial<SplitDraft>) => void; fields: ModelTableView['fields']; disabled: boolean; t: T }) {
    const orders = orderColumns(fields);
    const rules: Array<{ id: SplitRule; label: string }> = [
        { id: 'newest', label: t('studio_split.rule.newest', 'Take the newest, by') },
        { id: 'common', label: t('studio_split.rule.common', 'Take the most common') },
        { id: 'first', label: t('studio_split.rule.first', 'Take the first, by') },
    ];
    return (
        <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-xs text-[var(--text-secondary)]">{t('studio_split.rule.legend', 'When rows disagree')}</legend>
            {rules.map((r) => (
                <label key={r.id} className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-primary)]">
                    <input type="radio" name="split-rule" checked={d.rule === r.id} disabled={disabled} onChange={() => set({ rule: r.id })} />
                    {r.label}
                    {r.id !== 'common' && d.rule === r.id ? (
                        <Select aria-label={t('studio_split.rule.order', 'The column that says which row comes first')} value={d.order} disabled={disabled} onChange={(e) => set({ order: e.target.value })}>
                            {r.id === 'first' ? <option value="">{t('studio_split.rule.loaded', 'the order the rows were loaded in')}</option> : <option value="">{t('studio_split.pick', 'Pick a column')}</option>}
                            {orders.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                        </Select>
                    ) : null}
                </label>
            ))}
        </fieldset>
    );
}

function PreviewBlock({ q, d, format, t }: { q: ReturnType<typeof useSplitPreview>; d: SplitDraft; format: (n: number) => string; t: T }) {
    if (!shapeOf(d)) return <p className={MUTED}>{t('studio_split.incomplete', 'Pick the column that identifies one thing, and for the newest the column that says which row is newest.')}</p>;
    if (q.error) return <p className="text-xs text-[var(--text-secondary)]" role="alert">{refusalText(q.error, t)}</p>;
    const p = q.data;
    if (!p) return <p className={MUTED}>{t('studio_split.counting', 'Counting…')}</p>;
    if (p.errors.length) return <p className="text-xs text-[var(--text-secondary)]" role="status">{p.errors.join(' ')}</p>;
    return (
        <div className="flex flex-col gap-2" aria-live="polite">
            <Numbers p={p} d={d} format={format} t={t} />
            <Disagree p={p} d={d} format={format} t={t} />
            {p.unknownRows ? <p className={LINE}>{t('studio_split.unknown_rows', '{n} rows have no {key}: they stay, under the row below.', { n: format(p.unknownRows), key: d.key })}</p> : null}
            {p.capped ? <p className={MUTED}>{t('studio_split.capped', 'Counted over the first {n} rows.', { n: format(p.cap) })}</p> : null}
        </div>
    );
}

export default function SplitPanel({ appId, table, selected = [], disabled = false, onClose, api = splitApi }: SplitPanelProps) {
    const { t, resolvedLocale } = useTranslation();
    const format = useMemo(() => { const f = new Intl.NumberFormat(resolvedLocale); return (n: number) => f.format(n); }, [resolvedLocale]);
    const [d, setD] = useState<SplitDraft>(() => draftOf(selected, table.fields, t));
    const [inUse, setInUse] = useState<ImpactItem[] | null>(null);
    const set = (patch: Partial<SplitDraft>) => setD((x) => ({ ...x, ...patch }));
    const q = useSplitPreview(api, appId, table.id, d);
    const split = useModelChange(appId, (confirm: boolean) => api.split(appId, table.id, inputOf(d, confirm) as NonNullable<ReturnType<typeof inputOf>>));
    const send = (confirm = false) => split.mutate(confirm, {
        onSuccess: () => { toast.success(t('studio_split.done', '"{name}" is made; it is filled in a moment.', { name: d.name })); onClose(); },
        onError: (e) => { const used = fieldsInUseOf(e); if (used) setInUse(used); else toast.error(refusalText(e, t)); },
    });
    const others = table.fields.filter((f) => f.key !== d.key);
    const ready = inputOf(d) !== null && !q.data?.errors.length;
    return (
        <Drawer open modal={false} onClose={onClose} title={t('studio_split.title', 'Split into its own table')} footer={(
            <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={disabled || !ready} busy={split.isPending} onClick={() => send()}>{t('studio_split.split', 'Split')}</Button>
                <Button size="sm" variant="ghost" onClick={onClose}>{t('studio_split.cancel', 'Cancel')}</Button>
            </div>
        )}>
            <div className="flex flex-col gap-3 p-4" data-testid="split-panel">
                <Labeled label={t('studio_split.name', 'Name')}>
                    {(id) => <TextField id={id} value={d.name} disabled={disabled} onChange={(e) => set({ name: e.target.value })} />}
                </Labeled>
                <Labeled label={t('studio_split.key', 'One row per')}>
                    {(id) => (
                        <Select id={id} value={d.key} disabled={disabled} onChange={(e) => setD((x) => withKey(x, e.target.value, table.fields, t))}>
                            {table.fields.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                        </Select>
                    )}
                </Labeled>
                <ColumnChecks label={t('studio_split.columns', 'Columns that go with it')} value={d.columns} columns={others} disabled={disabled} onChange={(columns) => set({ columns })} />
                <PreviewBlock q={q} d={d} format={format} t={t} />
                <RuleChoice d={d} set={set} fields={table.fields} disabled={disabled} t={t} />
                <Labeled label={t('studio_split.unknown', 'Rows without a key go under')}>
                    {(id) => <TextField id={id} value={d.unknown} disabled={disabled} onChange={(e) => set({ unknown: e.target.value })} />}
                </Labeled>
                <label className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                    <Checkbox checked={d.dropColumns} disabled={disabled || !d.columns.length} onChange={(e) => set({ dropColumns: e.target.checked })} />
                    <span>{t('studio_split.drop', '{table} keeps {key} as its link and no longer keeps the moved columns. Nothing changes at the source.', { table: table.name, key: d.key })}</span>
                </label>
            </div>
            <ImpactConfirm items={inUse} onCancel={() => setInUse(null)} onConfirm={() => { setInUse(null); send(true); }} />
        </Drawer>
    );
}
