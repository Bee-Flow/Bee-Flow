import { useId } from 'react';
import type { SourceView } from '@/api/studioWarehouse';
import useTranslation from '@/hooks/useTranslation';
import { TextField } from '@/ui/fields';
import Labeled from './Labeled';
import { invalidInterval } from './sourceWizardModel';

interface Props {
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    minimum: number;
    group?: SourceView['groupSchedule'];
}

/** Empty is always manual. Presets and the free input edit the same whole-minute interval. */
export default function ScheduleField({ value, onChange, disabled, minimum, group }: Props) {
    const { t } = useTranslation();
    const noteId = useId();
    const invalid = invalidInterval(value, minimum);
    const choices = [
        { key: '', label: t('studio_workspace.interval_manual', 'Manual') },
        { key: '15', label: t('studio_workspace.interval_quarter', 'Every 15 min') },
        { key: '60', label: t('studio_workspace.interval_hour', 'Hourly') },
        { key: '1440', label: t('studio_workspace.interval_day', 'Every 24 hours') },
    ].filter((c) => !c.key || Number(c.key) >= minimum);
    const note = group && group.minutes === minimum
        ? t('studio_workspace.interval_group', '{table} groups these rows after each load. Allow at least {min} minutes between loads.', { table: group.table, min: minimum })
        : t('studio_workspace.interval_min', 'This server allows a load every {min} minutes or less often.', { min: minimum });
    return (
        <div className="space-y-2">
            <Labeled label={t('studio_warehouse.wizard.schedule', 'Load every … minutes (empty: only when you choose)')}>{(id) => (
                <TextField id={id} value={value} inputMode="numeric" disabled={disabled} aria-invalid={invalid || undefined}
                    aria-describedby={minimum > 1 ? noteId : undefined}
                    onChange={(e) => onChange(e.target.value.trim())} />
            )}</Labeled>
            <div className="flex flex-wrap gap-1">
                {choices.map((choice) => <button key={choice.key} type="button" disabled={disabled}
                    className="rounded-md border border-[var(--ui-border)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] aria-pressed:border-[var(--accent-primary)] aria-pressed:text-[var(--accent-primary)]"
                    aria-pressed={value === choice.key} onClick={() => onChange(choice.key)}>{choice.label}</button>)}
            </div>
            {minimum > 1 && <p id={noteId} className="text-xs leading-5 text-[var(--text-secondary)]">{note}</p>}
        </div>
    );
}
