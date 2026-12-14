/**
 * The measure picker: which measures of the data model a stat, a chart or a grid shows, how each
 * is shown ("Show as": its value, the previous period, the change from it, or its share of the
 * total), and what they are split by (nothing, or a date field per day, week, month, quarter or
 * year). A measure's time switches are offered as figures of their own ("Revenue, last year",
 * the entry { measure, time }: timeVariantModel.ts) once the binding is split by a date or has a
 * range. It writes a `measures` binding: { kind:'measures', measures, by?, filters? }. Parameters,
 * a range and sorting are left as the builder wrote them, and so is an entry the picker has no
 * word for (a year-to-date written by the builder).
 */
import { X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { INPUT_CLS } from '../inspector/panels/kit';
import { calendarView } from './calendarModel';
import type { Measure, MeasureEntry, MeasureModel, MeasuresBindingDraft, ShowAs } from './measuresModel';
import { DATE_LEVELS, FISCAL_LEVELS, SHOW_AS, TIME_SHOW_AS, dateFieldsOf, dateSplitOf, entryKey, measuresOf, showAsOf, withDateSplit, withMeasures, withShowAs } from './measuresModel';
import useMeasureModel from './useMeasureModel';
import { entryToAdd, fieldPathName, levelWord, showsTakenByOthers } from './measureColumns';
import MeasureFilters from './MeasureFilters';
import { entryTime, figureEntry, figureName, figuresOf } from './timeVariantModel';

export interface MeasurePickerProps {
    appId: string | null;
    binding: MeasuresBindingDraft;
    onChange: (next: MeasuresBindingDraft) => void;
    disabled?: boolean;
}

function showAsLabel(show: ShowAs, t: TranslateFn): string {
    switch (show) {
        case 'previous': return t('studio_measures.show_previous', 'Previous period');
        case 'change': return t('studio_measures.show_change', 'Change from the previous period');
        case 'changePct': return t('studio_measures.show_change_pct', 'Change in % from the previous period');
        case 'share': return t('studio_measures.show_share', 'Share of the total');
        default: return t('studio_measures.show_value', 'Value');
    }
}

interface ChosenMeasureProps {
    name: string;
    /** null: an entry the picker has no word for; it stays as the builder wrote it. */
    show: ShowAs | null;
    /** The ways another entry of the same measure is shown already. */
    taken: readonly ShowAs[];
    timed: boolean;
    disabled: boolean;
    onShow: (show: ShowAs) => void;
    onRemove: () => void;
}

/** One chosen measure: its name, how it is shown, and a button that takes it out. */
function ChosenMeasure({ name, show, taken, timed, disabled, onShow, onRemove }: ChosenMeasureProps) {
    const { t } = useTranslation();
    return (
        <li className="flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2 py-1 text-xs text-[var(--text-primary)]">
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {show ? (
                <select
                    className={`${INPUT_CLS} w-auto! py-0.5 text-xs`}
                    value={show}
                    disabled={disabled}
                    aria-label={`${t('studio_measures.show_as', 'Show as')}: ${name}`}
                    onChange={(e) => onShow(e.target.value as ShowAs)}
                >
                    {SHOW_AS.map((s) => (
                        <option key={s} value={s} disabled={s !== show && ((TIME_SHOW_AS.includes(s) && !timed) || taken.includes(s))}>{showAsLabel(s, t)}</option>
                    ))}
                </select>
            ) : null}
            <button
                type="button"
                disabled={disabled}
                onClick={onRemove}
                aria-label={t('studio_measures.picker_remove', 'Remove {name}', { name })}
                className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            >
                <X className="h-3 w-3" aria-hidden="true" />
            </button>
        </li>
    );
}

/** Why a comparison with the previous period cannot be picked yet. */
function CompareNote({ hasCalendar }: { hasCalendar: boolean }) {
    const { t } = useTranslation();
    return (
        <p className="text-xs text-[var(--text-secondary)]" data-testid="measure-picker-compare-note">
            {hasCalendar
                ? t('studio_measures.picker_compare_needs_split', 'To compare with the previous period, split by a date below.')
                : t('studio_measures.picker_compare_needs_calendar', 'To compare with the previous period, set the app\'s calendar first (Data, Models).')}
        </p>
    );
}

interface SplitSelectProps {
    binding: MeasuresBindingDraft;
    model: MeasureModel | null | undefined;
    first: Measure | undefined;
    levels: readonly string[];
    disabled: boolean;
    onChange: (next: MeasuresBindingDraft) => void;
}

/** "Split by": nothing, or a date field of the first measure's table per level, in words. */
function SplitSelect({ binding, model, first, levels, disabled, onChange }: SplitSelectProps) {
    const { t } = useTranslation();
    const split = dateSplitOf(binding);
    return (
        <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_measures.picker_by', 'Split by')}</span>
            <select
                className={INPUT_CLS}
                value={split ? `${split.date}|${split.level}` : ''}
                disabled={disabled}
                onChange={(e) => {
                    const [date, level] = e.target.value.split('|');
                    onChange(withDateSplit(binding, date && level ? { date, level } : null));
                }}
            >
                <option value="">{t('studio_measures.picker_by_none', 'Nothing (one total)')}</option>
                {dateFieldsOf(first, model).flatMap((field) => levels.map((level) => (
                    <option key={`${field}|${level}`} value={`${field}|${level}`}>
                        {t('studio_measures.picker_by_date', '{field} per {level}', { field: fieldPathName(model, first?.table, field), level: levelWord(level, t) })}
                    </option>
                )))}
            </select>
        </label>
    );
}

type Figure = ReturnType<typeof figuresOf>[number] & { key: string };

/** The figures of the switches on every measure that the binding does not show yet; none when it shows no periods. */
function openFigures(all: ReturnType<typeof measuresOf>, model: Parameters<typeof figuresOf>[1], chosen: unknown[], t: Parameters<typeof figuresOf>[2], timed: boolean): Figure[] {
    if (!timed) return [];
    return all.flatMap((m) => figuresOf(m, model, t).map((f) => ({ key: m.key, ...f })))
        .filter((f) => !chosen.some((e) => entryKey(e) === f.key && entryTime(e) === f.time));
}

/** The entry an option of the add list stands for: `key` for a measure, `key|time` for a figure. */
function pickedEntry(value: string, figures: Figure[], chosen: unknown[], timed: boolean): MeasureEntry | null {
    const [key, time] = value.split('|');
    const figure = time ? figures.find((f) => f.key === key && f.time === time) : null;
    if (figure) return figureEntry(figure.key, figure.time);
    return key ? entryToAdd(chosen, key, timed) : null;
}

export default function MeasurePicker({ appId, binding, onChange, disabled = false }: MeasurePickerProps) {
    const { t } = useTranslation();
    const q = useMeasureModel(appId);
    const all = measuresOf(q.data);
    const chosen = Array.isArray(binding.measures) ? binding.measures : [];
    const chosenKeys = chosen.map(entryKey);
    const nameOf = (k: string | null) => all.find((m) => m.key === k)?.name || k || '';
    const entryName = (entry: unknown, k: string | null) => {
        const time = entryTime(entry);
        return time ? figureName(nameOf(k), time, t) : nameOf(k);
    };
    const first = all.find((m) => m.key === chosenKeys[0]);
    const split = dateSplitOf(binding);
    // A comparison with the previous period needs the calendar, and a date split or a range to be a period.
    const calendar = calendarView(q.data);
    const hasCalendar = !!calendar;
    // A fiscal year that does not start in January: its quarters and years are offered too.
    const levels: readonly string[] = calendar && calendar.fiscalYearStartMonth !== 1 ? [...DATE_LEVELS, ...FISCAL_LEVELS] : DATE_LEVELS;
    const timed = hasCalendar && (!!split || binding.range !== undefined);
    // A measure already shown can be added again, shown another way (its value beside its change in %).
    const addable = all.filter((m) => entryToAdd(chosen, m.key, timed) !== null);
    // The figures of the switches on each measure: picked once each, and only over periods.
    const figures = openFigures(all, q.data, chosen, t, timed);

    if (q.isSuccess && all.length === 0) {
        return <p className="text-xs text-[var(--text-secondary)]" data-testid="measure-picker-empty">{t('studio_measures.picker_empty', 'This app has no measures yet. Define one in the data view first.')}</p>;
    }
    return (
        <div className="flex flex-col gap-2" data-testid="measure-picker">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_measures.picker_label', 'Measures')}</span>
            {chosen.length ? (
                <ul className="flex flex-col gap-1.5">
                    {chosen.map((entry, i) => (
                        <ChosenMeasure
                            key={`${chosenKeys[i]}-${i}`}
                            name={entryName(entry, chosenKeys[i])}
                            show={showAsOf(entry)}
                            taken={showsTakenByOthers(chosen, i)}
                            timed={timed}
                            disabled={disabled}
                            onShow={(s) => onChange(withShowAs(binding, i, s))}
                            onRemove={() => onChange(withMeasures(binding, chosen.filter((_, j) => j !== i)))}
                        />
                    ))}
                </ul>
            ) : null}
            {chosen.length && !timed ? <CompareNote hasCalendar={hasCalendar} /> : null}
            {addable.length + figures.length > 0 ? (
                <select
                    className={INPUT_CLS}
                    value=""
                    disabled={disabled}
                    aria-label={t('studio_measures.picker_add', 'Add a measure')}
                    onChange={(e) => {
                        const entry = pickedEntry(e.target.value, figures, chosen, timed);
                        if (entry) onChange(withMeasures(binding, [...chosen, entry]));
                    }}
                >
                    <option value="">{t('studio_measures.picker_add', 'Add a measure')}</option>
                    {addable.map((m) => <option key={m.key} value={m.key}>{m.name || m.key}</option>)}
                    {figures.map((f) => <option key={`${f.key}|${f.time}`} value={`${f.key}|${f.time}`}>{f.name}</option>)}
                </select>
            ) : null}
            <SplitSelect binding={binding} model={q.data} first={first} levels={levels} disabled={disabled || chosen.length === 0} onChange={onChange} />
            <MeasureFilters appId={appId} binding={binding} table={first?.table} onChange={onChange} disabled={disabled} />
        </div>
    );
}
