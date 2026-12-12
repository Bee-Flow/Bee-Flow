/**
 * "Over time": the time variants of a measure as switches in its panel (timeVariantModel.ts).
 * Each switch adds a figure with a fixed name that a chart picks ("Revenue, last year"). A switch
 * needs a date to count over: a measure without one is asked which date, and an app without a
 * calendar gets one in its own zone with the same save (the note says so). A version of a measure
 * follows its parent's switches and shows them read-only.
 */
import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Select } from '@/ui/fields';
import { humanizeFieldKey } from '@/components/automation/Builder/mapping/core';
import type { Measure, MeasureModel } from './measuresModel';
import type { MeasureDraft } from './measureEdit';
import { dateFieldsOfTable, tableByRef } from './measureEdit';
import { calendarView, monthName, weekdayName, appZone } from './calendarModel';
import { TIME_VARIANTS, parentOf, switchesOf, variantHint, variantLabel } from './timeVariantModel';
import type { TimeVariant } from './timeVariantModel';
import { Labelled } from './MeasureForm';

export interface TimeVariantSwitchesProps {
    measure: Measure | null;
    model: MeasureModel | null | undefined;
    draft: MeasureDraft;
    definition?: unknown;
    disabled?: boolean;
    onDraft: (d: MeasureDraft) => void;
}

/** A version: the switches of the measure it follows, read-only. */
function FollowsParent({ measure, model, draft }: { measure: Measure | null; model: MeasureModel | null | undefined; draft: MeasureDraft }) {
    const { t } = useTranslation();
    const parent = parentOf(measure ?? { key: '', versionOf: draft.versionOf }, model);
    const on = switchesOf(parent, model);
    return (
        <p className="text-sm text-[var(--ui-text-muted)]" data-testid="variants-follow">
            {t('studio_measures.tv_follows', 'Follows {name}: {variants}', {
                name: parent?.name || parent?.key || draft.versionOf || '',
                variants: on.length ? on.map((v) => variantLabel(v, t)).join(' · ') : t('studio_measures.tv_none', 'none'),
            })}
        </p>
    );
}

/** Which date a switch counts over, asked when the measure has none yet. */
function DateQuestion({ draft, model, disabled, onDraft }: { draft: MeasureDraft; model: MeasureModel | null | undefined; disabled: boolean; onDraft: (d: MeasureDraft) => void }) {
    const { t } = useTranslation();
    const dates = dateFieldsOfTable(tableByRef(model, draft.table));
    if (!dates.length) return <p className="text-sm text-[var(--ui-danger)]" role="alert">{t('studio_measures.tv_no_date_field', 'This table has no date field, so it has no periods to compare. Add a date to the table first.')}</p>;
    return (
        <Labelled label={t('studio_measures.tv_which_date', 'Which date does it count over?')}>
            <Select value={draft.dateField} disabled={disabled} onChange={(e) => onDraft({ ...draft, dateField: e.target.value })} data-testid="variants-date">
                <option value="">{t('studio_measures.tv_pick_date', 'Pick a date')}</option>
                {dates.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
            </Select>
        </Labelled>
    );
}

/** The calendar the same save sets up, when the app has none. */
function CalendarNote({ definition }: { definition: unknown }) {
    const { t, locale } = useTranslation();
    return (
        <p className="text-xs text-[var(--ui-text-muted)]" data-testid="variants-calendar-note">
            {t('studio_measures.tv_calendar_note', 'Saving also sets up the app\'s calendar: {zone}, the year starts in {month}, the week on {day}. Change it under Calendar.', {
                zone: appZone(definition), month: monthName(1, locale), day: weekdayName('monday', locale),
            })}
        </p>
    );
}

export default function TimeVariantSwitches({ measure, model, draft, definition, disabled = false, onDraft }: TimeVariantSwitchesProps) {
    const { t } = useTranslation();
    const idBase = useId();
    const version = !!(draft.versionOf || measure?.versionOf);
    const dateName = dateFieldsOfTable(tableByRef(model, draft.table)).find((f) => f.key === draft.dateField);
    // A field without a name of its own reads by its key made readable (invoice_date: "Invoice date"), never the raw key.
    const dateLabel = dateName?.name && dateName.name !== draft.dateField ? dateName.name : humanizeFieldKey(draft.dateField);
    const toggle = (v: TimeVariant, on: boolean) => {
        const next = on ? [...draft.variants, v] : draft.variants.filter((x) => x !== v);
        onDraft({ ...draft, variants: TIME_VARIANTS.filter((x) => next.includes(x)) });
    };
    return (
        <section className="flex flex-col gap-2" data-testid="time-variants">
            <h3 className="text-xs font-medium text-[var(--ui-text-muted)]">
                {draft.dateField
                    ? t('studio_measures.tv_title_on', 'Over time, on {date}', { date: dateLabel })
                    : t('studio_measures.tv_title', 'Over time')}
            </h3>
            {version ? <FollowsParent measure={measure} model={model} draft={draft} /> : (
                <>
                    <ul className="flex flex-col gap-1.5">
                        {TIME_VARIANTS.map((v) => (
                            <li key={v} className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
                                <input id={`${idBase}-${v}`} type="checkbox" className="mt-0.5" checked={draft.variants.includes(v)} disabled={disabled} onChange={(e) => toggle(v, e.target.checked)} />
                                <label htmlFor={`${idBase}-${v}`} className="flex flex-col">
                                    {variantLabel(v, t)}
                                    <span className="text-xs text-[var(--text-tertiary)]">{variantHint(v, t)}</span>
                                </label>
                            </li>
                        ))}
                    </ul>
                    {draft.variants.length && !draft.dateField ? <DateQuestion draft={draft} model={model} disabled={disabled} onDraft={onDraft} /> : null}
                    {draft.variants.length && !calendarView(model) ? <CalendarNote definition={definition} /> : null}
                </>
            )}
        </section>
    );
}
