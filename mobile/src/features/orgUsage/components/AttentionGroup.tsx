/** What needs attention (the web's AttentionCard): only drawn when something does. */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { Group, ListRow } from '@/shared/ui';

import type { AttentionRow } from '../model/attention';
import type { ReportTabId } from '../model/tabs';

export function AttentionGroup({ rows, onOpenTab }: { rows: readonly AttentionRow[]; onOpenTab: (tab: ReportTabId, sub?: string) => void }) {
    const t = useTranslation();
    if (rows.length === 0) return null;
    return (
        <Group title={t('usage.ov_attention', 'Needs attention')}>
            {rows.map((row) => (
                <ListRow
                    key={row.id}
                    testID={`attention-${row.id}`}
                    title={row.text}
                    wrapTitle
                    meta={row.moreLabel}
                    onPress={() => onOpenTab(row.tab, row.subTab)}
                />
            ))}
        </Group>
    );
}
