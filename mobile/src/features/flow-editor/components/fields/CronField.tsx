/**
 * A schedule — the web's visual schedule builder (agent-hub
 * `Builder/flow/ScheduleBuilder.tsx`) over model/schedule.ts, its port: pick a
 * shape (every N minutes, hourly, daily, weekly, monthly), fill in the time,
 * and the cron is written for you. Anything that is not one of those shapes
 * is held in Custom and round-trips untouched; only strings the server's cron
 * grammar accepts are ever generated.
 *
 * The chosen shape is kept here, not re-derived from the cron on every render:
 * a Custom "0 9 * * *" reads as Daily, and the author who picked Custom to
 * type one must not be flipped out of it mid-sentence.
 */

import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import {
    cronFromPreset,
    describeCron,
    isWeekdaySchedule,
    presetFromCron,
    SCHEDULE_MODES,
    WEEKDAYS,
    weekdayLabel,
    type SchedulePreset,
} from '@/features/flow-editor/model';
import { Chip, TextField } from '@/shared/ui';

import { FieldRow } from './FieldRow';
import { NumberField } from './NumberField';
import { SelectField } from './SelectField';

type Loose = { mode: string } & Record<string, unknown>;

interface PartProps {
    preset: Loose;
    set: (patch: Record<string, unknown>) => void;
    disabled: boolean;
}

const MODE_WORDS: Record<(typeof SCHEDULE_MODES)[number], [string, string]> = {
    minute: ['automations.schedule_builder.every_n_minutes', 'Every N minutes'],
    hourly: ['automations.schedule_builder.hourly', 'Hourly'],
    daily: ['automations.schedule_builder.daily', 'Daily'],
    weekday: ['automations.schedule.weekdays', 'Weekdays'],
    weekly: ['automations.schedule_builder.weekly', 'Weekly'],
    monthly: ['automations.schedule_builder.monthly', 'Monthly'],
    custom: ['automations.schedule_builder.advanced_custom_pattern', 'Advanced — custom pattern'],
};

/** Keep the previous time across a deliberate switch. */
export function switchMode(preset: Loose, mode: string, currentCron: string): Loose {
    if (mode === 'custom') return { mode, cron: currentCron };
    if (mode === 'minute') return { mode, everyN: preset.everyN ?? 5 };
    if (mode === 'weekday') return { mode: 'weekly', hour: preset.hour ?? 9, minute: preset.minute ?? 0, days: [1, 2, 3, 4, 5] };
    const next = mode === 'weekly' ? { ...preset, mode, days: [1] } : { ...preset, mode };
    return presetFromCron(cronFromPreset(next));
}

function visibleMode(cron: string, preset: Loose): string {
    if (preset.mode === 'custom') return 'custom';
    if (!cron.trim()) return '';
    return preset.mode === 'weekly' && isWeekdaySchedule(preset.days) ? 'weekday' : preset.mode;
}

function TimeRow({ preset, set, disabled }: PartProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.pair}>
            <View style={styles.half}>
                <NumberField label={t('automations.schedule.hour', 'Hour')} value={preset.hour ?? 9} min={0} max={23} integer onChange={(n) => set({ hour: n })} disabled={disabled} />
            </View>
            <View style={styles.half}>
                <NumberField label={t('automations.schedule.minute', 'Minute')} value={preset.minute ?? 0} min={0} max={59} integer onChange={(n) => set({ minute: n })} disabled={disabled} />
            </View>
        </View>
    );
}

function Weekdays({ days, onChange, disabled }: { days: number[]; onChange: (days: number[]) => void; disabled: boolean }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.days}>
            {WEEKDAYS.map((d) => {
                const on = days.includes(d.id);
                return (
                    <Chip
                        key={d.id}
                        label={weekdayLabel(d.id, t)}
                        selected={on}
                        onPress={() => onChange(on ? days.filter((x) => x !== d.id) : [...days, d.id])}
                        disabled={disabled || (on && days.length === 1)}
                    />
                );
            })}
        </View>
    );
}

function ModeFields({ preset, set, disabled }: PartProps) {
    const t = useTranslation();
    switch (preset.mode) {
        case 'minute':
            return <NumberField label={t('mobile.flow.schedule.every_n', 'Every how many minutes')} value={preset.everyN ?? 1} min={1} max={59} integer onChange={(n) => set({ everyN: n })} disabled={disabled} />;
        case 'hourly':
            return <NumberField label={t('mobile.flow.schedule.at_minute', 'At minute')} value={preset.minute ?? 0} min={0} max={59} integer onChange={(n) => set({ minute: n })} disabled={disabled} />;
        case 'weekly':
            return (
                <>
                    <Weekdays days={Array.isArray(preset.days) ? (preset.days as number[]) : [1]} onChange={(days) => set({ days })} disabled={disabled} />
                    <TimeRow preset={preset} set={set} disabled={disabled} />
                </>
            );
        case 'monthly':
            return (
                <>
                    <NumberField label={t('automations.settings.day_of_month', 'Day of the month')} value={preset.day ?? 1} min={1} max={31} integer onChange={(n) => set({ day: n })} disabled={disabled} />
                    <TimeRow preset={preset} set={set} disabled={disabled} />
                </>
            );
        case 'custom':
            return (
                <TextField
                    label={t('mobile.flow.schedule.cron', 'Cron expression')}
                    value={String(preset.cron ?? '')}
                    onChangeText={(cron) => set({ cron })}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!disabled}
                />
            );
        default:
            return <TimeRow preset={preset} set={set} disabled={disabled} />;
    }
}

export function CronField({
    value,
    onChange,
    label,
    hint,
    disabled = false,
    testID,
}: {
    value: string | null | undefined;
    onChange: (cron: string) => void;
    label?: string;
    hint?: string | null;
    disabled?: boolean;
    testID?: string;
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const cron = value ?? '';
    const [preset, setPreset] = useState<Loose>(() => presetFromCron(cron) as SchedulePreset & Loose);
    const [seen, setSeen] = useState(cron);
    if (seen !== cron) {
        setSeen(cron);
        if (cronFromPreset(preset) !== cron) setPreset(presetFromCron(cron) as SchedulePreset & Loose);
    }
    const commit = (next: Loose) => {
        setPreset(next);
        const out = cronFromPreset(next);
        setSeen(out);
        if (out !== cron) onChange(out);
    };
    const options = SCHEDULE_MODES.map((m) => ({ value: m, label: t(...MODE_WORDS[m]) }));
    const mode = visibleMode(cron, preset);
    return (
        <FieldRow label={label} hint={hint ?? (cron.trim() ? describeCron(cron) : null)} testID={testID}>
            <View style={styles.body}>
                <SelectField
                    value={mode}
                    options={options}
                    prompt={t('automations.schedule.choose', 'Choose when to run')}
                    onChange={(next) => commit(switchMode(preset, next, cron))}
                    disabled={disabled}
                    testID={testID ? `${testID}-mode` : undefined}
                />
                {mode ? <ModeFields preset={preset} set={(patch) => commit({ ...preset, ...patch })} disabled={disabled} /> : null}
            </View>
        </FieldRow>
    );
}

const makeStyles = (theme: Theme) => ({
    body: { gap: theme.spacing.md } satisfies ViewStyle,
    pair: { flexDirection: 'row', gap: theme.spacing.md } satisfies ViewStyle,
    half: { flex: 1 } satisfies ViewStyle,
    days: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing[1.5] } satisfies ViewStyle,
});
