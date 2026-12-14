/**
 * "Make this a model", on the right: the plan for a flat model table, found from its rows by the
 * server (which columns decide which, counted, never a value of a row), as a short list in three
 * blocks: what one row is; the things in the table, each with its key, its columns and its rows; and
 * only the choices the data forces (keys whose rows disagree, rows without a key). The person unticks
 * or renames a thing and makes the whole model in one go: every thing split off, the table linked to
 * each by its key, every row kept. One primary button: Make the model.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { fieldsInUseOf } from '@/api/studioWarehouseModels';
import type { ImpactItem, ModelTableView } from '@/api/studioWarehouseModels';
import { modelPlanApi } from '@/api/studioWarehouseModelPlan';
import type { ModelPlan, ModelPlanApi } from '@/api/studioWarehouseModelPlan';
import type { SplitRule } from '@/api/studioWarehouseSplit';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Checkbox, Select, TextField } from '@/ui/fields';
import { ImpactConfirm } from '../map/ImpactList';
import { refusalText } from '../sourcesModel';
import { useModelChange } from './modelTableQueries';
import { draftOfPlan, fieldName, inputOfDraft, thingLine, type MakeModelDraft, type ThingDraft } from './makeModelModel';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';
const LINE = 'text-sm text-[var(--text-primary)]';
const HEAD = 'text-xs font-medium text-[var(--text-secondary)]';

export interface MakeModelPanelProps {
    appId: string;
    table: ModelTableView;
    disabled?: boolean;
    onClose: () => void;
    /** Injectable for tests. */
    api?: ModelPlanApi;
}

function useShape(api: ModelPlanApi, appId: string, tableId: string) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: ['studio-warehouse-models', appId, 'shape', tableId],
        queryFn: () => api.shape(appId, tableId),
        enabled: attached && !!appId,
        staleTime: 60_000,
        retry: false,
    }, client);
}

interface BlockProps { plan: ModelPlan; d: MakeModelDraft; table: ModelTableView; format: (n: number) => string; disabled: boolean; t: T; setThing: (key: string, patch: Partial<ThingDraft>) => void }

function ThingsBlock({ plan, d, table, format, disabled, t, setThing }: BlockProps) {
    const name = (k: string) => fieldName(table.fields, k);
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_model.things', 'Things in this table')}>
            <h3 className={HEAD}>{t('studio_model.things', 'Things in this table')}</h3>
            {d.things.map((x) => {
                const p = plan.things.find((y) => y.key === x.key);
                return (
                    <div key={x.key} className="flex flex-col gap-1" data-testid="plan-thing">
                        <label className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                            <Checkbox checked={x.take} disabled={disabled} onChange={(e) => setThing(x.key, { take: e.target.checked })} />
                            <span>{thingLine(x, table.fields, t)}</span>
                        </label>
                        {p ? <p className={`${MUTED} pl-6`}>{t('studio_model.thing_rows', '{n} rows, {collapsed} repeats collapse', { n: format(p.values), collapsed: format(p.collapsed) })}</p> : null}
                        {x.take ? <TextField className="ml-6" aria-label={t('studio_model.thing_name', 'Name of the table of {key}', { key: name(x.key) })} value={x.name} disabled={disabled} onChange={(e) => setThing(x.key, { name: e.target.value })} /> : null}
                    </div>
                );
            })}
            {plan.notThings.map((x) => (
                <p key={x.column} className={MUTED}>{x.within
                    ? t('studio_model.stays_in', '{column} stays in {thing}', { column: name(x.column), thing: x.within })
                    : t('studio_model.no_thing', '{column} is no thing: {n} values and no columns of its own', { column: name(x.column), n: format(x.values) })}</p>
            ))}
            {plan.date ? <p className={LINE}>{plan.date.calendar
                ? t('studio_model.date_calendar', '{field} on the calendar ({n} days)', { field: name(plan.date.field), n: format(plan.date.days) })
                : t('studio_model.date_plain', '{field} is the main date ({n} days); a calendar under Measures splits it by month and year', { field: name(plan.date.field), n: format(plan.date.days) })}</p> : null}
        </section>
    );
}

function DecideBlock({ plan, d, table, format, disabled, t, setThing }: BlockProps) {
    const lines = d.things.filter((x) => x.take).flatMap((x) => {
        const p = plan.things.find((y) => y.key === x.key);
        if (!p) return [];
        const out = [];
        if (p.disagree) {
            out.push(
                <label key={`${x.key}-rule`} className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-primary)]">
                    {t('studio_model.disagree', '{n} of {name} with more than one value: take', { n: format(p.disagree), name: x.name })}
                    <Select aria-label={t('studio_model.rule', 'Which value counts for {name}', { name: x.name })} value={x.rule} disabled={disabled} onChange={(e) => setThing(x.key, { rule: e.target.value as SplitRule })}>
                        {x.order ? <option value="newest">{t('studio_model.rule_newest', 'the newest, by {field}', { field: fieldName(table.fields, x.order) })}</option> : null}
                        <option value="common">{t('studio_split.rule.common', 'Take the most common')}</option>
                    </Select>
                </label>,
            );
        }
        if (p.unknownRows) {
            out.push(
                <label key={`${x.key}-unknown`} className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-primary)]">
                    {t('studio_model.unknown_rows', '{n} rows without {key} stay, under', { n: format(p.unknownRows), key: fieldName(table.fields, x.key) })}
                    <TextField aria-label={t('studio_split.unknown', 'Rows without a key go under')} value={x.unknown} disabled={disabled} onChange={(e) => setThing(x.key, { unknown: e.target.value })} />
                </label>,
            );
        }
        return out;
    });
    return (
        <section className="flex flex-col gap-2" aria-label={t('studio_model.decide', 'To decide')}>
            <h3 className={HEAD}>{t('studio_model.decide', 'To decide')}</h3>
            {lines.length ? lines : <p className={MUTED}>{t('studio_model.nothing_to_decide', 'Nothing: every key has one value of each column, and every row has its keys.')}</p>}
        </section>
    );
}

function PlanBody({ q, d, table, format, disabled, t, setThing, setGrain }: { q: ReturnType<typeof useShape>; d: MakeModelDraft | null; table: ModelTableView; format: (n: number) => string; disabled: boolean; t: T; setThing: BlockProps['setThing']; setGrain: (on: boolean) => void }) {
    if (q.error) return <p className="text-xs text-[var(--text-secondary)]" role="alert">{refusalText(q.error, t)}</p>;
    const plan = q.data;
    if (!plan || !d) return <p className={MUTED}>{t('studio_model.reading', 'Reading which columns decide which…')}</p>;
    if (plan.errors.length) return <p className="text-xs text-[var(--text-secondary)]" role="status">{plan.errors.join(' ')}</p>;
    if (!plan.things.length) return <p className={LINE} role="status">{t('studio_model.flat_none', 'No group of columns repeats in this table: it already is one kind of row.')}</p>;
    const block = { plan, d, table, format, disabled, t, setThing };
    return (
        <div className="flex flex-col gap-4" aria-live="polite">
            <section className="flex flex-col gap-1" aria-label={t('studio_model.row', 'One row is')}>
                <h3 className={HEAD}>{t('studio_model.row', 'One row is')}</h3>
                {plan.grain ? (
                    <label className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                        <Checkbox checked={d.grain} disabled={disabled} onChange={(e) => setGrain(e.target.checked)} />
                        <span>{t('studio_model.grain', '{fields} is unique: every refresh checks it', { fields: plan.grain.fields.map((k) => fieldName(table.fields, k)).join(t('studio_split.grain.and', ' and ')) })}</span>
                    </label>
                ) : <p className={MUTED}>{t('studio_model.no_grain', 'No column or pair of columns is unique here.')}</p>}
            </section>
            <ThingsBlock {...block} />
            <DecideBlock {...block} />
            {plan.capped ? <p className={MUTED}>{t('studio_split.capped', 'Counted over the first {n} rows.', { n: format(plan.cap) })}</p> : null}
            <p className={MUTED}>{t('studio_model.keeps', '{table} keeps every row and each key as its link. Nothing changes at the source.', { table: table.name })}</p>
        </div>
    );
}

export default function MakeModelPanel({ appId, table, disabled = false, onClose, api = modelPlanApi }: MakeModelPanelProps) {
    const { t, resolvedLocale } = useTranslation();
    const format = useMemo(() => { const f = new Intl.NumberFormat(resolvedLocale); return (n: number) => f.format(n); }, [resolvedLocale]);
    const q = useShape(api, appId, table.id);
    const [edited, setEdited] = useState<MakeModelDraft | null>(null);
    const [inUse, setInUse] = useState<ImpactItem[] | null>(null);
    const d = edited ?? (q.data ? draftOfPlan(q.data, t) : null);
    const setThing = (key: string, patch: Partial<ThingDraft>) => d && setEdited({ ...d, things: d.things.map((x) => (x.key === key ? { ...x, ...patch } : x)) });
    const make = useModelChange(appId, (confirm: boolean) => api.makeModel(appId, table.id, inputOfDraft(d as MakeModelDraft, q.data as ModelPlan, confirm) as NonNullable<ReturnType<typeof inputOfDraft>>));
    const send = (confirm = false) => make.mutate(confirm, {
        onSuccess: (r) => { toast.success(t('studio_model.done', '{n} tables are made and linked; they are filled in a moment.', { n: r.things.length })); onClose(); },
        onError: (e) => { const used = fieldsInUseOf(e); if (used) setInUse(used); else toast.error(refusalText(e, t)); },
    });
    const ready = !!d && !!q.data && inputOfDraft(d, q.data) !== null;
    return (
        <Drawer open modal={false} onClose={onClose} title={t('studio_model.title', 'Make this a model')} footer={(
            <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={disabled || !ready} busy={make.isPending} onClick={() => send()}>{t('studio_model.make', 'Make the model')}</Button>
                <Button size="sm" variant="ghost" onClick={onClose}>{t('studio_split.cancel', 'Cancel')}</Button>
            </div>
        )}>
            <div className="flex flex-col gap-3 p-4" data-testid="make-model-panel">
                <PlanBody q={q} d={d} table={table} format={format} disabled={disabled} t={t} setThing={setThing} setGrain={(grain) => d && setEdited({ ...d, grain })} />
            </div>
            <ImpactConfirm items={inUse} onCancel={() => setInUse(null)} onConfirm={() => { setInUse(null); send(true); }} />
        </Drawer>
    );
}
