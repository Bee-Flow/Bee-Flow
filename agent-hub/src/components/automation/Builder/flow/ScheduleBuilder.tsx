import { useId, useState, type ReactNode } from 'react';
import Toggle from '@/components/shared/Toggle';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import { fieldLabelClass, FOCUS_RING, hintTextClass, inputClass } from './settings/formStyles';
import {
    WEEKDAYS, TIMEZONE_OPTIONS, presetFromCron, cronFromPreset, frequencyOf, scheduleFor,
    withDayToggled, type SchedulePreset,
} from './scheduleBuilderUtils';
import ScheduleSummary, { useSchedulePreview, type Preview, type ScheduleValue } from './SchedulePreview';

interface Props {
    cron?: string | null;
    tz?: string | null;
    skipHolidays?: boolean;
    onChange: (v: ScheduleValue) => void;
}

/** Autosaving inspector. An empty schedule stays empty until the author chooses a frequency. */
export default function ScheduleBuilder({ cron, tz, skipHolidays, onChange }: Props) {
    const value = { cron: cron || '', tz: tz || 'Europe/Amsterdam', skipHolidays: !!skipHolidays };
    const preview = useSchedulePreview(value);
    return <ScheduleFields value={value} onChange={onChange} preview={preview} />;
}

interface FieldsProps {
    value: ScheduleValue;
    onChange: (v: ScheduleValue) => void;
    preview: Preview;
}

/** Keep the raw field when a pattern looks like a preset halfway through typing. */
export function ScheduleFields({ value, onChange, preview }: FieldsProps) {
    const { t } = useTranslation();
    const { cron, tz, skipHolidays } = value;
    const preset = presetFromCron(cron);
    const [custom, setCustom] = useState<string | null>(null);
    const [expanded, setExpanded] = useState(false);
    useAdjustOnChange([cron], () => {
        if (custom !== cron) setCustom(null);
    });
    const mode = custom === cron ? 'custom' : frequencyOf(cron, preset);
    const selectMode = (next: string) => {
        setCustom(next === 'custom' ? cron : null);
        setExpanded(false);
        if (next !== 'custom') onChange({ ...value, cron: cronFromPreset(scheduleFor(next, preset)) });
    };
    const update = (patch: Partial<ScheduleValue>) => onChange({ ...value, ...patch });
    return (
        <div className="@container/schedule space-y-3">
            <div className="grid items-end gap-3 @[340px]/schedule:grid-cols-2">
                <Field label={t('automations.settings.frequency', 'How often')}>
                    <select data-editor-entry className={inputClass()} value={mode} onChange={(e) => selectMode(e.target.value)}>
                        {!mode && <option value="" disabled>{t('automations.schedule.choose', 'Choose when to run')}</option>}
                        <option value="minute">{t('automations.schedule_builder.every_n_minutes', 'Every N minutes')}</option>
                        <option value="hourly">{t('automations.schedule_builder.hourly', 'Hourly')}</option>
                        <option value="daily">{t('automations.schedule_builder.daily', 'Daily')}</option>
                        <option value="weekday">{t('automations.schedule.weekdays', 'Weekdays')}</option>
                        <option value="weekly">{t('automations.schedule_builder.weekly', 'Weekly')}</option>
                        <option value="monthly">{t('automations.schedule_builder.monthly', 'Monthly')}</option>
                        <option value="custom">{t('automations.schedule.custom', 'Custom schedule')}</option>
                    </select>
                </Field>
                <Field label={t('automations.settings.timezone', 'Time zone')}>
                    <select className={inputClass()} value={tz} onChange={(e) => update({ tz: e.target.value })}>
                        {!TIMEZONE_OPTIONS.includes(tz) && <option value={tz}>{tz}</option>}
                        {TIMEZONE_OPTIONS.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
                    </select>
                </Field>
            </div>
            {mode && mode !== 'custom' && (
                <Timing preset={preset} change={(next) => update({ cron: cronFromPreset(next) })} />
            )}
            {mode && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                    <HolidayToggle checked={skipHolidays} onChange={(next) => update({ skipHolidays: next })} />
                    {mode !== 'custom' && (
                        <button type="button" className={`rounded underline underline-offset-2 ${FOCUS_RING}`}
                            aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                            {expanded ? t('automations.settings.hide_cron', 'Hide cron notation') : t('automations.settings.show_cron', 'Show cron notation')}
                        </button>
                    )}
                </div>
            )}
            {(mode === 'custom' || (expanded && !!mode)) && (
                <Pattern cron={cron} invalid={preview.status === 'invalid'} onEdit={(next) => {
                    setCustom(next);
                    update({ cron: next });
                }} />
            )}
            <ScheduleSummary value={value} preview={preview} />
        </div>
    );
}

function HolidayToggle({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
    const { t } = useTranslation();
    const id = useId();
    const label = t('automations.schedule.dutch_holidays', 'Skip Dutch public holidays');
    return (
        <div className="flex items-center gap-2">
            <Toggle id={id} size="sm" checked={checked} onChange={onChange} ariaLabel={label} />
            <label htmlFor={id} className="cursor-pointer">{label}</label>
        </div>
    );
}

function Pattern({ cron, invalid, onEdit }: { cron: string; invalid: boolean; onEdit: (next: string) => void }) {
    const { t } = useTranslation();
    const hintId = useId();
    return (
        <div>
            <Field label={t('automations.settings.cron', 'Cron notation')}>
                <input
                    type="text" value={cron} onChange={(e) => onEdit(e.target.value)} spellCheck={false}
                    aria-invalid={invalid} aria-describedby={hintId} placeholder="0 9 * * 1" className={`${inputClass()} font-mono`}
                />
            </Field>
            <p id={hintId} className={`mt-1 ${hintTextClass()}`}>
                {t('automations.schedule.pattern_hint', 'Minute (0–59) · hour (0–23) · day (1–31) · month (1–12) · weekday (0–7, Sunday is 0 or 7). Use * for every value, 1-5 for a range, 1,3 for a list or */5 for a step.')}
            </p>
        </div>
    );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className={`block min-w-0 space-y-1 ${fieldLabelClass()}`}><span className="block">{label}</span>{children}</label>;
}

interface TimingProps {
    preset: SchedulePreset;
    change: (next: SchedulePreset) => void;
}

function Timing({ preset, change }: TimingProps) {
    const { t } = useTranslation();
    const { mode, everyN = 1, day = 1, hour = 9, minute = 0 } = preset;
    const set = (patch: Partial<SchedulePreset>) => change({ ...preset, ...patch });
    if (mode === 'minute') return (
        <div>
            <NumberChoice label={t('automations.schedule.interval', 'Minutes between runs')} min={1} max={59} value={everyN} set={(n) => set({ everyN: n })} />
            {60 % everyN !== 0 && <p className={hintTextClass()}>{t('automations.schedule.interval_hint', 'The interval restarts on the hour. The last gap each hour is shorter.')}</p>}
        </div>
    );
    if (mode === 'hourly') return (
        <NumberChoice label={t('automations.schedule_builder.minute_of_the_hour', 'Minute of the hour')} max={59} value={minute} set={(n) => set({ minute: n })} />
    );
    return (
        <>
            <div className="grid grid-cols-2 items-end gap-3 @[340px]/schedule:grid-cols-[repeat(auto-fit,minmax(96px,1fr))]">
                {mode === 'monthly' && <NumberChoice label={t('automations.settings.day_of_month', 'Day of the month')} min={1} max={31} value={day} set={(n) => set({ day: n })} />}
                <NumberChoice label={t('automations.schedule.hour', 'Hour')} max={23} value={hour} set={(n) => set({ hour: n })} />
                <NumberChoice label={t('automations.schedule.minute', 'Minute')} max={59} value={minute} set={(n) => set({ minute: n })} />
            </div>
            {mode === 'monthly' && day > 28 && <p className={hintTextClass()}>{t('automations.schedule.short_month', 'Months without this day are skipped.')}</p>}
            {(mode === 'daily' || mode === 'weekly') && <Days preset={preset} change={change} />}
        </>
    );
}

function NumberChoice({ label, min = 0, max, value, set }: { label: string; min?: number; max: number; value: number; set: (n: number) => void }) {
    return (
        <Field label={label}>
            <select className={`${inputClass()} tabular-nums`} value={value} onChange={(e) => set(Number(e.target.value))}>
                {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => (
                    <option key={n} value={n}>{min ? n : String(n).padStart(2, '0')}</option>
                ))}
            </select>
        </Field>
    );
}

function Days({ preset, change }: TimingProps) {
    const { t } = useTranslation();
    return (
        <fieldset className="min-w-0">
            <legend className={`mb-1 ${fieldLabelClass()}`}>{t('automations.settings.days', 'Days')}</legend>
            <div className="grid grid-cols-7 gap-1">
                {WEEKDAYS.map(({ id, label }) => {
                    const selected = preset.days?.includes(id) ?? true;
                    const last = selected && preset.days?.length === 1;
                    return (
                        <button
                            key={id} type="button" aria-pressed={selected} aria-disabled={last}
                            onClick={() => { if (!last) change(withDayToggled(preset, id)); }}
                            className={`min-h-8 rounded-md border text-xs font-medium transition ${FOCUS_RING} ${selected
                                ? 'bg-[var(--text-primary)] border-[var(--text-primary)] text-[var(--bg-card)]'
                                : 'bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--text-primary)]'}`}
                        >
                            {t(`automations.schedule.day_${label.toLowerCase()}`, label)}
                        </button>
                    );
                })}
            </div>
            {preset.days?.length === 1 && <p className={`mt-1 ${hintTextClass()}`}>{t('automations.schedule.keep_day', 'Select another day before removing the last one.')}</p>}
        </fieldset>
    );
}
