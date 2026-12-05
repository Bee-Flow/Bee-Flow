/**
 * Adoption per group (the web's GroupsTable): members, how many used AI,
 * makers, spend and the area used most. Groups with fewer than five members
 * arrive folded into one "Other groups" row, so no small group can be read as
 * a few people.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Group, ListRow, NoteRow, ProgressBar, Text } from '@/shared/ui';

import { groupLines, type GroupLine } from '../mirror/groupLines';
import type { AdoptionGroups } from '../model/adoptionTypes';
import { areaLabel } from '../model/areas';
import { fInt, fMoney } from '../model/format';

export { groupLines };

function GroupRow({ line, currency }: { line: GroupLine; currency: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const pct = line.adoptionRate == null ? null : Math.round(line.adoptionRate);
    const facts = [
        `${t('adoption.groups_col_members', 'Members')} ${fInt(line.members)}`,
        line.aiActive == null ? null : `${t('adoption.groups_col_active', 'AI-active')} ${fInt(line.aiActive)}`,
        line.makers == null ? null : `${t('adoption.groups_col_makers', 'Makers')} ${fInt(line.makers)}`,
        line.cost == null ? null : `${t('adoption.groups_col_cost', 'AI cost')} ${fMoney(line.cost, currency)}`,
        line.topArea ? `${t('adoption.groups_col_area', 'Most used area')} ${areaLabel(line.topArea, t)}` : null,
    ].filter(Boolean);
    return (
        <View style={styles.row} testID={`group-${line.key}`}>
            <ListRow title={line.name} subtitle={line.sub} meta={pct == null ? '—' : `${pct}%`} wrapTitle />
            {pct == null ? null : (
                <View style={styles.bar}>
                    <ProgressBar fraction={pct / 100} label={`${t('adoption.groups_col_rate', 'Adoption')} ${line.name}`} tint={theme.chart[2]} />
                </View>
            )}
            <Text variant="caption" tone="tertiary" style={styles.facts}>{facts.join(' · ')}</Text>
        </View>
    );
}

export function AdoptionGroupsList({ data, currency }: { data: AdoptionGroups; currency: string }) {
    const t = useTranslation();
    const lines = groupLines(data, t);
    return (
        <Group
            title={t('adoption.groups_title', 'Adoption by group')}
            footer={t('adoption.groups_fold_note', 'groups with fewer than 5 members are folded into “Other groups”')}
        >
            {lines.length === 0 ? (
                <NoteRow>
                    <Text variant="caption" tone="tertiary">{t('adoption.groups_empty', 'No groups in this organisation yet.')}</Text>
                </NoteRow>
            ) : null}
            {lines.map((line) => (
                <GroupRow key={line.key} line={line} currency={currency} />
            ))}
        </Group>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        row: { paddingBottom: theme.spacing.sm },
        bar: { paddingHorizontal: theme.spacing.lg },
        facts: { paddingHorizontal: theme.spacing.lg, paddingTop: theme.spacing.xs },
    });
