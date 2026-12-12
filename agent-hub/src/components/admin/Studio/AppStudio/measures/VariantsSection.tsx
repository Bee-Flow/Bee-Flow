/**
 * The variants of a saved measure that are no time switch (TimeVariantSwitches has those), in its
 * panel: the ones saved so far (each a saved dataset a
 * chart, number tile or grid picks by its name), and a form to make one by hand: how it adds up
 * (from the start of the year, quarter or month, or over the last months), what it is compared
 * with (the previous period, a year earlier) and what it shows (the earlier value, the change,
 * the change in %), or its share of the total, with the numbers before saving. A variant the form
 * can show is changed in the same form; a removal names the screens that show the variant first.
 * A variant is a saved dataset, which only the owner makes, changes or removes (`data_manage`): a
 * builder reads them, and one line says who makes them.
 */
import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { previewErrorText } from './useModelSave';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Select, TextField } from '@/ui/fields';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useDatasets from '../bi/useDatasets';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';
import type { Measure, MeasureModel } from './measuresModel';
import { dateFieldsOf } from './measuresModel';
import { calendarView } from './calendarModel';
import { screensUsingDataset, tableByRef } from './measureEdit';
import { previewMeasureRead } from './measureApi';
import { ACCUMULATE, COMPARE, SHOW, emptyVariant, variantDescriptor, variantDraftOf, variantEntry, variantText, variantsOf } from './variantModel';
import type { AccumulateChoice, CompareChoice, ShowChoice, VariantDraft } from './variantModel';
import { Labelled } from './MeasureForm';
import { legacyOf } from './timeVariantModel';
import NumbersPreview from './NumbersPreview';

export interface VariantsSectionProps {
    appId: string;
    measure: Measure;
    model: MeasureModel | null | undefined;
    definition?: unknown;
    disabled?: boolean;
}

function accumulateLabel(a: AccumulateChoice, t: TranslateFn): string {
    switch (a) {
        case 'ytd': return t('studio_measures.acc_ytd', 'From the start of the year');
        case 'qtd': return t('studio_measures.acc_qtd', 'From the start of the quarter');
        case 'mtd': return t('studio_measures.acc_mtd', 'From the start of the month');
        case 'rolling3': return t('studio_measures.acc_rolling', 'The last {n} months', { n: '3' });
        case 'rolling12': return t('studio_measures.acc_rolling', 'The last {n} months', { n: '12' });
        default: return t('studio_measures.acc_none', 'Each month on its own');
    }
}

function compareLabel(c: CompareChoice, t: TranslateFn): string {
    switch (c) {
        case 'previousPeriod': return t('studio_measures.cmp_previous_period', 'The previous month');
        case 'previousYear': return t('studio_measures.cmp_previous_year', 'The same month a year earlier');
        case 'share': return t('studio_measures.cmp_share', 'Share of the total');
        default: return t('studio_measures.cmp_none', 'Nothing');
    }
}

function showLabel(s: ShowChoice, t: TranslateFn): string {
    if (s === 'change') return t('studio_measures.show_change_plain', 'The change');
    if (s === 'changePct') return t('studio_measures.show_change_pct_plain', 'The change in %');
    return t('studio_measures.show_earlier', 'The earlier value');
}

/** A saved variant being changed: its dataset and its form. */
interface Editing { id: string; draft: VariantDraft }

/** The name of a date field of the measure's table, or the field as written when it has none. */
function dateName(measure: Measure, model: MeasureModel | null | undefined, field: string): string {
    const found = (tableByRef(model, measure.table || '')?.fields || []).find((f) => f.key === field);
    return found?.name || field;
}

/** Whether another saved view than `ownId` has `name` (case and spaces at the ends aside). */
function nameInUse(datasets: readonly unknown[], name: string, ownId: string | null): boolean {
    const wanted = name.trim().toLowerCase();
    if (!wanted) return false;
    return datasets.some((ds) => {
        const row = ds as { id?: unknown; name?: unknown };
        return row.id !== ownId && typeof row.name === 'string' && row.name.trim().toLowerCase() === wanted;
    });
}

/** The name of the variant, with why it cannot be saved under a name that is taken. */
function VariantName({ value, taken, onChange }: { value: string; taken: boolean; onChange: (name: string) => void }) {
    const { t } = useTranslation();
    return (
        <Labelled label={t('studio_measures.variant_name', 'Name of the variant')}>
            <TextField value={value} onChange={(e) => onChange(e.target.value)} />
            {taken ? <p className="text-xs text-[var(--ui-danger)]" data-testid="variant-name-taken">{t('studio_measures.variant_name_taken', 'A saved view already has this name. Give the variant another one.')}</p> : null}
        </Labelled>
    );
}

const canSave = (descriptor: unknown, d: VariantDraft, nameTaken: boolean): boolean => !!descriptor && !!d.name.trim() && !nameTaken && !!d.dateField;

function VariantForm({ appId, measure, model, editing, onDone }: { appId: string; measure: Measure; model: MeasureModel | null | undefined; editing: Editing | null; onDone: () => void }) {
    const { t } = useTranslation();
    const { saveDataset, saving, datasets } = useDatasets(appId);
    const dates = dateFieldsOf(measure, model);
    const [d, setD] = useState<VariantDraft>(() => editing?.draft ?? emptyVariant(measure.dateField || dates[0] || ''));
    const [error, setError] = useState<string | null>(null);
    const entry = variantEntry(measure.key, d);
    const descriptor = entry ? variantDescriptor(entry, d.dateField) : null;
    const needsCalendar = d.compare !== 'share' && !calendarView(model);
    const preview = useQuery({
        queryKey: ['studio-variant-preview', appId, JSON.stringify(descriptor)],
        queryFn: ({ signal }) => previewMeasureRead(appId, descriptor as NonNullable<typeof descriptor>, signal),
        enabled: !!descriptor && !needsCalendar,
        retry: false,
    });
    const set = (next: Partial<VariantDraft>) => { setD({ ...d, ...next }); setError(null); };
    const save = async () => {
        if (!descriptor) return;
        try {
            await saveDataset({ ...(editing ? { id: editing.id } : {}), name: d.name.trim(), tableId: tableByRef(model, measure.table || '')?.id ?? null, descriptor });
            onDone();
        } catch (err) { setError(messageOf(err, t('studio_measures.save_failed', 'The change could not be saved.'))); }
    };
    // Two saved views of one name cannot be told apart where views are picked.
    const nameTaken = nameInUse(datasets, d.name, editing?.id ?? null);
    const waiting = !entry ? t('studio_measures.variant_pick', 'Pick how it adds up or what it is compared with.')
        : needsCalendar ? t('studio_measures.variant_needs_calendar', 'This needs the app\'s calendar: set it in the Calendar group first.') : null;
    return (
        <div className="flex flex-col gap-3 rounded-md border border-[var(--border-default)] p-3" data-testid="variant-form">
            <VariantName value={d.name} taken={nameTaken} onChange={(name) => set({ name })} />
            <Labelled label={t('studio_measures.variant_compare', 'Compared with')}>
                <Select value={d.compare} onChange={(e) => set({ compare: e.target.value as CompareChoice })}>
                    {COMPARE.map((c) => <option key={c} value={c}>{compareLabel(c, t)}</option>)}
                </Select>
            </Labelled>
            {d.compare === 'previousPeriod' || d.compare === 'previousYear' ? (
                <Labelled label={t('studio_measures.variant_show', 'Shows')}>
                    <Select value={d.show} onChange={(e) => set({ show: e.target.value as ShowChoice })}>
                        {SHOW.map((s) => <option key={s} value={s}>{showLabel(s, t)}</option>)}
                    </Select>
                </Labelled>
            ) : null}
            {d.compare === 'share' ? null : (
                <Labelled label={t('studio_measures.variant_accumulate', 'Adds up')}>
                    <Select value={d.accumulate} onChange={(e) => set({ accumulate: e.target.value as AccumulateChoice })}>
                        {ACCUMULATE.map((a) => <option key={a} value={a}>{accumulateLabel(a, t)}</option>)}
                    </Select>
                </Labelled>
            )}
            <Labelled label={t('studio_measures.variant_date', 'Per month of')}>
                <Select value={d.dateField} onChange={(e) => set({ dateField: e.target.value })}>
                    {dates.map((f) => <option key={f} value={f}>{dateName(measure, model, f)}</option>)}
                </Select>
            </Labelled>
            <NumbersPreview preview={preview.data} loading={preview.isFetching} waiting={waiting}
                error={preview.isError ? previewErrorText(preview.error, t) : null} />
            {error ? <p className="text-sm text-[var(--ui-danger)]" role="alert">{error}</p> : null}
            <div className="flex items-center gap-2">
                <Button variant="primary" size="sm" busy={saving} disabled={!canSave(descriptor, d, nameTaken)} onClick={() => { void save(); }}>
                    {t('studio_measures.variant_save', 'Save the variant')}
                </Button>
                <Button variant="ghost" size="sm" onClick={onDone}>{t('studio_measures.cancel', 'Cancel')}</Button>
            </div>
        </div>
    );
}

export default function VariantsSection({ appId, measure, model, definition, disabled = false }: VariantsSectionProps) {
    const { t } = useTranslation();
    const { datasets, deleteDataset } = useDatasets(appId);
    const [adding, setAdding] = useState(false);
    const [editing, setEditing] = useState<Editing | null>(null);
    const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
    const [removeError, setRemoveError] = useState<string | null>(null);
    // A saved variant that is a time switch shows as the switch (timeVariantModel.ts); the dataset stays for what reads it.
    const folded = new Set((legacyOf(model, measure.key)?.datasets ?? []).map((d) => d.id));
    const variants = variantsOf(datasets, measure.key).filter((v) => !folded.has(v.id));
    const usedOn = removing ? screensUsingDataset(definition, removing.id) : [];
    const removeVariant = async () => {
        if (!removing) return;
        try {
            await deleteDataset(removing.id);
            setRemoving(null);
            setRemoveError(null);
        } catch (err) { setRemoveError(messageOf(err, t('studio_measures.variant_remove_failed', 'The variant could not be removed.'))); }
    };
    const formOpen = adding || !!editing;
    const manages = useMayDo('data_manage');
    return (
        <section className="flex flex-col gap-2" data-testid="variants-section">
            <h3 className="text-xs font-medium text-[var(--ui-text-muted)]">{t('studio_measures.tv_other_views', 'Other variants, saved as views')}</h3>
            {variants.length ? (
                <ul className="flex flex-col gap-1" aria-label={t('studio_measures.variants', 'Variants')}>
                    {variants.map((v) => {
                        const draft = variantDraftOf(v);
                        return (
                        <li key={v.id} className="flex items-center gap-2" data-testid="variant-row">
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm text-[var(--text-primary)]">{v.name || v.id}</span>
                                <span className="block truncate text-xs text-[var(--text-tertiary)]">{variantText(v.entry, t)}</span>
                            </span>
                            {draft && manages ? <IconButton icon={Pencil} label={t('studio_measures.variant_change', 'Change the variant {name}', { name: v.name || '' })} disabled={disabled || formOpen}
                                onClick={() => setEditing({ id: v.id, draft })} /> : null}
                            {manages ? <IconButton icon={Trash2} label={t('studio_measures.variant_remove', 'Remove the variant {name}', { name: v.name || '' })} disabled={disabled}
                                onClick={() => { setRemoveError(null); setRemoving({ id: v.id, name: v.name || '' }); }} /> : null}
                        </li>
                        );
                    })}
                </ul>
            ) : <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_measures.tv_other_views_none', 'For a comparison the switches above do not make (the quarter to date, the previous month, a share of the total), save a view.')}</p>}
            {!manages ? <OwnerPart text={t('studio_measures.variants_owner_only', 'The owner of the app makes, changes and removes the variants of a measure.')} /> : formOpen ? <VariantForm key={editing?.id ?? 'new'} appId={appId} measure={measure} model={model} editing={editing} onDone={() => { setAdding(false); setEditing(null); }} /> : (
                <div>
                    <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setAdding(true)}>{t('studio_measures.variant_add', 'Make a variant')}</Button>
                </div>
            )}
            <ConfirmDialog
                open={!!removing}
                destructive
                title={t('studio_measures.variant_remove_title', 'Remove the variant "{name}"?', { name: removing?.name ?? '' })}
                description={[
                    usedOn.length
                        ? t('studio_measures.remove_used_screens', 'These screens show it and will show nothing in its place until you change them: {names}.', { names: usedOn.join(', ') })
                        : t('studio_measures.remove_unused', 'No screen of the app shows it.'),
                    removeError ?? '',
                ].filter(Boolean).join(' ')}
                confirmLabel={t('studio_measures.remove', 'Remove')}
                cancelLabel={t('studio_measures.cancel', 'Cancel')}
                onConfirm={removeVariant}
                onCancel={() => { setRemoving(null); setRemoveError(null); }}
            />
        </section>
    );
}
