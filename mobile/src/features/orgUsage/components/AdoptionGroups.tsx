/**
 * Adoption per group (the web's GroupsTable): members, how many used AI,
 * makers, spend and the area used most. Groups with fewer than five members
 * arrive folded into one "Other groups" row, so no small group can be read as
 * a few people.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Group, ListRow, NoteRow, ProgressBar, Text } from '@/shared/ui';

import type { AdoptionGroups } from '../model/adoptionTypes';
import { areaLabel } from '../model/areas';
import { fInt, fMoney } from '../model/format';

interface GroupLine {
    key: string;
    name: string;
    sub: string;
    members: number;
    aiActive: number | null;
    adoptionRate: number | null;
    makers: number | null;
    cost: number | null;
    topArea: string | null;
}

function sourceLabel(source: string, t: TranslateFn): string {
    if (source === 'entra') return t('adoption.groups_src_entra', 'Entra ID');
    if (source === 'nextcloud') return t('adoption.groups_src_nextcloud', 'Nextcloud');
    return t('adoption.groups_src_local', 'Bee Flow');
}

export function groupLines(data: AdoptionGroups, t: TranslateFn): GroupLine[] {
    const lines: GroupLine[] = data.groups.map((g) => ({
        key: g.id, name: g.name, sub: sourceLabel(g.source, t), members: g.members, aiActive: g.aiActive,
        adoptionRate: g.adoptionRate, makers: g.makers, cost: g.cost, topArea: g.topArea,
    }));
    const f = data.folded;
    if (f) {
        lines.push({
            key: '__folded',
            name: t('adoption.groups_folded', 'Other groups ({n})', { n: f.count }),
            // A merged set that is itself under five people shows its size only.
            sub: f.aiActive == null
                ? t('adoption.groups_folded_withheld', 'fewer than 5 members in total · figures withheld')
                : t('adoption.groups_folded_sub', 'fewer than 5 members each'),
            members: f.members, aiActive: f.aiActive, adoptionRate: f.adoptionRate, makers: f.makers, cost: f.cost, topArea: f.topArea,
        });
    }
    return lines;
}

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
