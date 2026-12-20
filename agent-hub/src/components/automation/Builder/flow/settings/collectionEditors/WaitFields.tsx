import { useState, type ChangeEvent } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import AccordionSection from '../../AccordionSection';
import { WAIT_UNIT_FACTOR, clampWaitSeconds, durationDisplay, waitLimits, waitUnitFor, type WaitUnit } from '../../waitDuration';
import { controlSurfaceClass, FormRow } from '../formPrimitives';
import type { WaitFieldsProps } from '../collectionEditors.types';

function localTime(iso: string) {
    const instant = new Date(iso);
    if (!Number.isFinite(instant.getTime())) return '';
    return new Date(instant.getTime() - instant.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function WaitFields({ durationOnly, draft, set, errorSections = new Set() }: WaitFieldsProps) {
    const { t } = useTranslation();
    const mode = draft.waitMode || 'duration';
    const label = t('automation_waits.mode', 'Resume after');
    const until = t('automation_waits.until', 'Date and time');
    const timeout = t('automation_waits.timeout', 'Callback timeout');
    return (
        <AccordionSection stepType="wait" sectionKey="config" title={t('automations.collection_editors.configuration', 'Configuration')} defaultOpen forceOpen={errorSections.has('config')}>
            <FormRow label={label} hint={durationOnly ? t('automation_waits.mainOnly', 'Use a duration here. Add a wait to the main flow to resume on a date or an external callback.') : undefined}>
                <select className={controlSurfaceClass('w-full px-2 py-1.5 text-sm')} value={mode} disabled={durationOnly && mode === 'duration'} aria-label={label} onChange={event => set('waitMode', event.target.value)}>
                    <option value="duration">{t('automation_waits.duration', 'Duration')}</option>
                    <option disabled={durationOnly} value="until">{until}</option>
                    <option disabled={durationOnly} value="callback">{t('automation_waits.callback', 'External callback')}</option>
                </select>
            </FormRow>
            {mode === 'until' && (
                <FormRow label={until} required hint={t('automation_waits.timezone', 'Your time zone is {zone}. A past date continues immediately. Dry runs skip this wait.', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}>
                    <input type="datetime-local" value={localTime(draft.until)} aria-label={until}
                        onChange={event => set('until', event.target.value ? new Date(event.target.value).toISOString() : '')}
                        className={controlSurfaceClass('w-full px-2 py-1.5 text-sm')} />
                </FormRow>
            )}
            {mode === 'callback' && (
                <FormRow label={timeout} required hint={t('automation_waits.help', 'Wait for up to 30 days. Send the callback details with the previous HTTP request or create a token in Runs. Dry runs skip this wait.')}>
                    <DurationFields callback label={timeout} seconds={Number(draft.callbackTimeoutSeconds ?? 604800)}
                        onSeconds={value => set('callbackTimeoutSeconds', value)} />
                </FormRow>
            )}
            {mode === 'duration' && (
                <FormRow label={t('automations.collection_editors.wait_for', 'Wait for')} required
                    hint={t('automations.collection_editors.up_to_24_hours_dry_run', 'Up to 24 hours. Dry-run skips the wait.')}>
                    <DurationFields label={t('automations.collection_editors.wait_duration', 'Wait duration')}
                        seconds={Number(draft.seconds ?? 5) || 5} onSeconds={value => set('seconds', value)} />
                </FormRow>
            )}
        </AccordionSection>
    );
}

type DurationProps = { callback?: boolean; label: string; seconds: number; onSeconds: (value: number) => void };

function DurationFields({ callback = false, label, seconds: value, onSeconds }: DurationProps) {
    const { t } = useTranslation();
    const seconds = clampWaitSeconds(value, callback);
    const { min, max } = waitLimits(callback);
    // Display unit is derived ONCE on mount and held locally — switching the
    // unit only re-interprets the display; the stored value stays `seconds`
    // and is never re-emitted on mount (no autosave churn on open).
    const [unit, setUnit] = useState(() => waitUnitFor(seconds, callback));
    const factor = WAIT_UNIT_FACTOR[unit] || 1;
    // While the field is being edited the user's raw text wins. Clamping on
    // every keystroke made the field unusable: emptying it gives
    // `Number('') === 0` — not NaN, so the old guard never fired — and
    // `Math.max(1, 0)` snapped it straight back to 1, so you could never
    // clear-and-retype (BFSF-345).
    const [typed, setTyped] = useState<string | null>(null);
    const display = typed ?? durationDisplay(seconds, unit);

    const commit = (raw: string) => {
        const n = Number(raw);
        if (raw == null || String(raw).trim() === '' || !Number.isFinite(n) || n <= 0) return false;
        onSeconds(clampWaitSeconds(n * factor, callback));
        return true;
    };
    const onValue = (e: ChangeEvent<HTMLInputElement, HTMLInputElement>) => {
        setTyped(e.target.value);
        commit(e.target.value);
    };
    // Dropping the raw text on blur is what restores the last stored value
    // when the field was left empty or nonsense.
    const onBlur = () => { setTyped(null); };
    // Switching the unit keeps the number the user is looking at and
    // re-interprets it (5 seconds → 5 minutes), instead of rescaling it into
    // a rounded-to-zero 0.08 that sits below the field's own minimum.
    const onUnit = (e: ChangeEvent<HTMLSelectElement, HTMLSelectElement>) => {
        const next = e.target.value as WaitUnit;
        const n = Number(display);
        setUnit(next);
        setTyped(null);
        if (Number.isFinite(n) && n > 0) onSeconds(clampWaitSeconds(n * WAIT_UNIT_FACTOR[next], callback));
    };

    // `inputClass()` bakes in `w-full`; adding `w-auto` next to it leaves two
    // utilities racing for one property (won by stylesheet order, not class
    // order — see formStyles.js), which let the unit select eat the whole row
    // and collapsed the number field to its spinner. Both controls carry
    // their own width instead.
    const controlSize = 'px-2 py-1.5 text-sm';
    return (
        <div className="flex items-stretch gap-1.5">
            <input
                type="number"
                min={durationDisplay(min, unit)}
                max={max / factor}
                step={unit === 'seconds' ? 1 : 'any'}
                value={display}
                onChange={onValue}
                onBlur={onBlur}
                aria-label={label}
                className={controlSurfaceClass(`flex-1 min-w-[5rem] ${controlSize}`)}
            />
            <select
                value={unit}
                onChange={onUnit}
                className={controlSurfaceClass(`w-auto shrink-0 ${controlSize}`)}
                aria-label={t('automations.collection_editors.duration_unit', 'Duration unit')}
            >
                <option value="seconds">{t('automations.collection_editors.seconds', 'seconds')}</option>
                <option value="minutes">{t('automations.collection_editors.minutes', 'minutes')}</option>
                <option value="hours">{t('automations.collection_editors.hours', 'hours')}</option>
                {callback && <option value="days">{t('automations.collection_editors.days', 'days')}</option>}
            </select>
        </div>
    );
}
