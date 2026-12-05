/**
 * Tasks that ended early (OrgTerminationsPanel): how many per period, the
 * agents that stop most with how many of their stops look caused by a large
 * input, and the latest 200 stops in a virtualised list. Only sanitised
 * metadata; messages are never logged. The person is a pseudonym unless an
 * audited reveal named them. The Quality tab's cards, views and reveal banner
 * come in as `header`.
 */

import React, { type ReactElement } from 'react';
import { FlatList, StyleSheet, View, type ListRenderItem } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { shortModel } from '@/features/usage';
import { absoluteDate } from '@/shared/lib/display';
import { BarChart, EmptyState, Group, ListRow } from '@/shared/ui';

import type { TerminationsReport } from '../api/endpoints';
import { isLargeInput } from '../model/quality';
import { periodLabel, terminationTypeLabel, terminationsPerPeriod } from '../model/report';
import type { Termination, TerminationsByAgent } from '../model/types';

function TerminationRow({ row }: { row: Termination }) {
    const t = useTranslation();
    const what = [row.person?.name, row.agentName, row.model ? shortModel(row.model) : null, row.errorCode].filter(Boolean).join(' · ');
    return (
        <ListRow
            title={terminationTypeLabel(row.type, t)}
            subtitle={row.errorLine ? `${what} — ${row.errorLine}` : what || undefined}
            meta={absoluteDate(row.timestamp)}
        />
    );
}

function AgentRow({ agent, large }: { agent: TerminationsByAgent; large: number }) {
    const t = useTranslation();
    const parts = [
        `${t('org.terminations_kpi_max_tokens', 'Max tokens')} ${agent.maxTokens}`,
        `${t('org.terminations_kpi_max_iterations', 'Max iterations')} ${agent.maxIterations}`,
        `${t('org.terminations_col_errors', 'Errors')} ${agent.errors}`,
        `${t('org.terminations_col_aborted', 'Aborted')} ${agent.aborted}`,
        large > 0 ? `${t('org.terminations_large_input', 'Large input')} ${large}` : null,
    ].filter(Boolean);
    return <ListRow title={agent.agentName ?? agent.agentId ?? '—'} subtitle={parts.join(' · ')} meta={String(agent.total)} wrapTitle />;
}

const renderItem: ListRenderItem<Termination> = ({ item }) => <TerminationRow row={item} />;
const keyOf = (item: Termination) => String(item.id);

export function TerminationsPane({
    report,
    showTokens,
    header,
    refresh,
}: {
    report: TerminationsReport;
    showTokens: boolean;
    header: ReactElement;
    refresh: { refreshing: boolean; onRefresh: () => void };
}) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const { timeline, rows, byAgent } = report;
    const columns = terminationsPerPeriod(timeline).map((p) => ({ label: periodLabel(p.period), value: p.count }));
    const largeBy = new Map<string, number>();
    for (const r of rows) {
        if (isLargeInput(r, showTokens)) largeBy.set(r.agentId ?? '', (largeBy.get(r.agentId ?? '') ?? 0) + 1);
    }
    const listHeader = (
        <View style={styles.header}>
            {header}
            <Group title={t('org.terminations_over_time', 'Terminations over time')}>
                <View style={styles.chart}>
                    <BarChart columns={columns} tint={theme.chart[1]} />
                </View>
            </Group>
            {byAgent.length > 0 ? (
                <Group title={t('org.terminations_by_agent_title', 'Terminations by agent')}>
                    {byAgent.slice(0, 10).map((a) => (
                        <AgentRow key={a.agentId ?? a.agentName ?? '—'} agent={a} large={largeBy.get(a.agentId ?? '') ?? 0} />
                    ))}
                </Group>
            ) : null}
        </View>
    );
    return (
        <FlatList
            data={rows}
            keyExtractor={keyOf}
            renderItem={renderItem}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={<EmptyState icon="CircleCheck" title={t('org.terminations_empty', 'No terminations match the filters')} />}
            refreshing={refresh.refreshing}
            onRefresh={refresh.onRefresh}
        />
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        header: { gap: theme.spacing.md, paddingBottom: theme.spacing.lg },
        chart: { padding: theme.spacing.lg },
    });
