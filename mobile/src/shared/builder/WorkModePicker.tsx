/**
 * "How should I work?" — the web's Builder/chat/WorkModePicker.tsx as a chip
 * in the composer that opens a sheet of modes. The modes and the i18n prefix
 * of their words come from the builder that shows it (the automations
 * builder's list, App Studio's), so nothing here is about one of them.
 *
 * While a plan is being built (or paused) the chip says so instead of the
 * chosen mode: every follow-up continues that plan.
 */

import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Chip, Icon, OptionRow, Sheet, Text, ToggleRow, type IconName } from '@/shared/ui';

import { isPlanStatusInProgress } from './planBuild';

/** One work mode: the id that is stored and sent, and its words (`<prefix>.<key>`, `<prefix>.<key>_hint`). */
export interface WorkMode {
    id: string;
    icon: IconName;
    key: string;
    /** The English of `<prefix>.<key>`. */
    en: string;
    /** The English of `<prefix>.<key>_hint`. */
    hintEn: string;
}

export interface WorkModePickerProps {
    modes: readonly WorkMode[];
    /** i18n prefix of the mode words. */
    keyPrefix: string;
    value: string;
    onChange: (id: string) => void;
    disabled?: boolean;
    /** With a handler, the sheet offers "Check with me for big changes". */
    alwaysPlanLarge?: boolean;
    onAlwaysPlanLargeChange?: ((value: boolean) => void) | null;
    planStatus?: string | null;
    planVersion?: number | string | null;
    /** One sentence above the modes about where the changes land; the caller decides whether it applies. */
    note?: string | null;
}

const makeStyles = (theme: Theme) => ({
    notes: { gap: theme.spacing.sm, paddingHorizontal: theme.spacing.lg, paddingBottom: theme.spacing.sm } satisfies ViewStyle,
    glyph: { color: theme.colors.textSecondary },
});

/** The mode shown: the chosen one, else 'approve', else the first. */
function selectedMode(modes: readonly WorkMode[], value: string): WorkMode | undefined {
    return modes.find((m) => m.id === value) ?? modes.find((m) => m.id === 'approve') ?? modes[0];
}

/** What the sheet says above the modes: a plan in progress, and the caller's note. */
function Notes({ buildingPlan, note }: { buildingPlan: boolean; note: string | null }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    if (!buildingPlan && !note) return null;
    return (
        <View style={styles.notes}>
            {buildingPlan ? (
                <Text variant="caption" tone="tertiary">{t('automations.assistant.mode.building_plan_hint', 'Follow-up messages continue this plan. Your own work mode applies again when it is done.')}</Text>
            ) : null}
            {note ? <Text variant="caption" tone="tertiary" testID="work-mode-note">{note}</Text> : null}
        </View>
    );
}

export function WorkModePicker({
    modes, keyPrefix, value, onChange, disabled = false, alwaysPlanLarge = true, onAlwaysPlanLargeChange = null,
    planStatus = null, planVersion = null, note = null,
}: WorkModePickerProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [open, setOpen] = useState(false);
    const selected = selectedMode(modes, value);
    if (!selected) return null;
    const buildingPlan = isPlanStatusInProgress(planStatus);
    const label = buildingPlan
        ? t('automations.assistant.mode.building_plan', 'Building plan v{version}', { version: planVersion ?? '' })
        : t(`${keyPrefix}.${selected.key}`, selected.en);
    const title = t('automations.assistant.how_to_work', 'How should I work?');
    return (
        <>
            <Chip
                label={label}
                icon={<Icon name={buildingPlan ? 'Hammer' : selected.icon} size={14} color={styles.glyph.color} />}
                onPress={() => setOpen(true)}
                disabled={disabled}
                accessibilityHint={title}
                testID="work-mode"
            />
            <Sheet visible={open} onClose={() => setOpen(false)} title={title}>
                <Notes buildingPlan={buildingPlan} note={note} />
                {modes.map((m) => (
                    <OptionRow
                        key={m.id}
                        label={t(`${keyPrefix}.${m.key}`, m.en)}
                        description={t(`${keyPrefix}.${m.key}_hint`, m.hintEn)}
                        selected={m.id === value}
                        leading={<Icon name={m.icon} size={16} color={styles.glyph.color} />}
                        onPress={() => {
                            onChange(m.id);
                            setOpen(false);
                        }}
                        testID={`work-mode-${m.id}`}
                    />
                ))}
                {onAlwaysPlanLargeChange ? (
                    <ToggleRow
                        label={t('automations.assistant.check_big_changes', 'Check with me for big changes')}
                        value={alwaysPlanLarge}
                        onValueChange={onAlwaysPlanLargeChange}
                        testID="work-mode-large"
                    />
                ) : null}
            </Sheet>
        </>
    );
}
