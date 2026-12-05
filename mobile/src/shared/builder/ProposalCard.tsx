/**
 * "Preview of the change" — the web's Builder/chat/ProposalCard.tsx and
 * ProposalTables.tsx: a change the assistant staged instead of making, laid
 * out as rows (+ new, − removed, ~ changed) with every changed field as a
 * tick box, the tables it would create or use, and Make the change / Discard.
 * Nothing changes until the person presses the button.
 *
 * The rows arrive ready-made (ProposalView): the builder that shows the card
 * turns its own proposal into words, so this card works for any of them.
 * onApply gets the set of unticked field keys.
 */

import React, { useState } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, Icon, Text } from '@/shared/ui';

import { makeReviewCardStyles } from './cardStyles';
import type { ProposalFieldRow, ProposalRow, ProposalView } from './types';

export interface ProposalCardProps {
    proposal: ProposalView | null;
    running: boolean;
    applying: boolean;
    onApply: (excluded: Set<string>) => void;
    onDiscard: () => void;
}

const SIGN: Record<ProposalRow['kind'], string> = { added: '+', removed: '−', changed: '~' };

const makeStyles = (theme: Theme) => ({
    ...makeReviewCardStyles(theme),
    change: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.spacing.sm } satisfies ViewStyle,
    box: { width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, borderColor: theme.colors.borderDefault, alignItems: 'center', justifyContent: 'center' } satisfies ViewStyle,
    boxOn: { backgroundColor: theme.colors.accentPrimary, borderColor: theme.colors.accentPrimary } satisfies ViewStyle,
    onAccent: { color: theme.colors.accentPrimaryFg },
});

type Styles = ReturnType<typeof makeStyles>;

function FieldToggle({ field, on, onToggle, styles }: { field: ProposalFieldRow; on: boolean; onToggle: () => void; styles: Styles }) {
    return (
        <Pressable style={styles.row} onPress={onToggle} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={field.name} testID={`proposal-field-${field.key}`}>
            <View style={[styles.box, on && styles.boxOn]}>{on ? <Icon name="Check" size={14} color={styles.onAccent.color} /> : null}</View>
            <View style={styles.rowText}>
                <Text variant="caption" weight="semibold">{field.name}</Text>
                <Text variant="caption" tone="tertiary">{field.before}</Text>
                <Text variant="caption" style={styles.ai}>{`→ ${field.after}`}</Text>
            </View>
        </Pressable>
    );
}

function ChangeRow({ row, excluded, onToggle, styles }: { row: ProposalRow; excluded: Set<string>; onToggle: (key: string) => void; styles: Styles }) {
    return (
        <View style={styles.change}>
            <Text variant="body" weight="semibold" style={styles.ai}>{SIGN[row.kind]}</Text>
            <View style={styles.rowText}>
                <Text variant="body" weight="medium">{row.title}</Text>
                <Text variant="caption" tone="tertiary">{row.detail}</Text>
                {row.note ? <Text variant="caption" tone="tertiary">{row.note}</Text> : null}
                {row.fields.map((f) => <FieldToggle key={f.key} field={f} on={!excluded.has(f.key)} onToggle={() => onToggle(f.key)} styles={styles} />)}
            </View>
        </View>
    );
}

function Tables({ proposal, styles }: { proposal: ProposalView; styles: Styles }) {
    const t = useTranslation();
    const { newTables, usedTables } = proposal;
    return (
        <>
            {newTables.length ? <Text variant="caption" weight="semibold" tone="secondary">{t('automations.assistant.new_tables', 'New tables')}</Text> : null}
            {newTables.map((table) => (
                <View key={table.key} style={styles.row} testID="proposal-new-table">
                    <Icon name="Table2" size={14} color={styles.ai.color} />
                    <View style={styles.rowText}>
                        <Text variant="caption" weight="semibold">{table.name}</Text>
                        {table.scope ? (
                            <Text variant="caption" tone="tertiary">{table.scope === 'org' ? t('automations.assistant.table_scope_org', 'Organisation table') : t('automations.assistant.table_scope_personal', 'Personal table')}</Text>
                        ) : null}
                        {table.columns.length ? <Text variant="caption">{table.columns.join(', ')}</Text> : null}
                        <Text variant="caption" style={styles.ai}>{t('automations.assistant.table_created_on_apply', 'Created when you press Apply')}</Text>
                        {table.unused ? <Text variant="caption" tone="tertiary">{t('automations.assistant.table_not_used', 'Not used by a step yet')}</Text> : null}
                    </View>
                </View>
            ))}
            {usedTables.length ? <Text variant="caption" weight="semibold" tone="secondary">{t('automations.assistant.tables_used', 'Tables used')}</Text> : null}
            {usedTables.map((table) => (
                <Text key={table.key} variant="caption" testID="proposal-used-table">
                    {`${table.name} · ${t('automations.assistant.table_existing', 'existing')}${table.newlyBound ? ` · ${t('automations.assistant.table_newly_linked', 'newly linked')}` : ''}`}
                </Text>
            ))}
        </>
    );
}

export function ProposalCard({ proposal, running, applying, onApply, onDiscard }: ProposalCardProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
    if (!proposal) return null;
    const toggle = (key: string) => setExcluded((previous) => {
        const next = new Set(previous);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
    });
    const busy = running || applying;
    const count = proposal.rows.length + proposal.newTables.length;
    return (
        <View style={styles.card} testID="assistant-proposal">
            <View style={styles.head}>
                <Text variant="body" weight="semibold" style={styles.rowText}>{t('handover.proposal.title', 'Preview of the change')}</Text>
                <Text variant="caption" tone="tertiary">{`${count} ${t('automations.assistant.changes', 'changes')}`}</Text>
            </View>
            <View style={styles.body}>
                <Tables proposal={proposal} styles={styles} />
                {proposal.rows.map((row) => <ChangeRow key={row.key} row={row} excluded={excluded} onToggle={toggle} styles={styles} />)}
                <Text variant="caption" tone="tertiary">{t('handover.proposal.apply_hint', 'Saying yes in the chat does not make this change. Press Make the change to apply it, or Discard to drop it. The assistant hears which one you chose.')}</Text>
            </View>
            <View style={styles.foot}>
                <Button variant="ghost" size="sm" label={t('automations.assistant.discard', 'Discard')} onPress={onDiscard} disabled={busy} testID="proposal-discard" />
                <Button
                    size="sm"
                    iconName="Check"
                    label={applying && proposal.newTables.length ? t('automations.assistant.applying_tables', 'Creating table…') : t('handover.proposal.apply', 'Make the change')}
                    onPress={() => onApply(excluded)}
                    disabled={busy}
                    loading={applying}
                    testID="proposal-apply"
                />
            </View>
        </View>
    );
}
