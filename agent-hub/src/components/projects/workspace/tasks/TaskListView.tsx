// The placeholder of the Tasks tab while its tasks load.

import { useTranslation } from '@/hooks/useTranslation';
import { Skeleton } from '../workspaceUi';

const ROW_CARD_CLASS = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)] overflow-hidden';

/** Pulsing placeholder rows while the tasks load. */
export function TasksSkeleton() {
    const { t } = useTranslation();
    return (
        <div className={ROW_CARD_CLASS}>
            <Skeleton rows={5} variant="rows" label={t('project_tasks.loading', 'Loading tasks…')} testId="tasks-skeleton" className="space-y-0 divide-y divide-[var(--border-subtle)]" barClassName="!h-10 !rounded-none" />
        </div>
    );
}
