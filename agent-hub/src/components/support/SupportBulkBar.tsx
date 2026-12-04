import type React from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { TEXT_SM, cx } from '@/ui/cx';
import { priorityBadges } from './supportInboxLabels';
import type { useSupportBulk } from './useSupportInboxActions';

/** A toolbar control is 28 high (the kit's small control). */
const SMALL = 'h-[var(--ui-height-control-sm)]';

/** The bar above the thread rows once something is ticked: resolve, set a priority or add a tag to all of them. */
export default function SupportBulkBar({ bulk }: { bulk: ReturnType<typeof useSupportBulk> }) {
    const { t } = useTranslation();
    const { selectedIds, setSelectedIds, bulkBusy, runBulk } = bulk;
    if (selectedIds.size === 0) return null;
    return (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-3 py-2">
            <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('support.support_inbox_selected', '{count} selected', { count: selectedIds.size })}</span>
            <Button variant="secondary" size="sm" disabled={bulkBusy} onClick={() => runBulk('resolve')}>{t('support.support_inbox_resolve', 'Resolve')}</Button>
            <Select
                disabled={bulkBusy}
                defaultValue=""
                className={SMALL}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) => { if (e.target.value) { runBulk('priority', { priority: e.target.value }); e.target.value = ''; } }}
            >
                <option value="">{t('support.support_inbox_set_priority', 'Set priority…')}</option>
                {Object.entries(priorityBadges(t)).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </Select>
            <TextField
                placeholder={t('support.support_inbox_add_tag_enter', 'Add tag + Enter')}
                disabled={bulkBusy}
                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter' && (e.target as HTMLInputElement).value.trim()) { runBulk('tag', { tag: (e.target as HTMLInputElement).value.trim() }); (e.target as HTMLInputElement).value = ''; } }}
                className={cx(SMALL, 'w-32')}
            />
            <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>{t('support.support_inbox_clear', 'Clear')}</Button>
        </div>
    );
}
