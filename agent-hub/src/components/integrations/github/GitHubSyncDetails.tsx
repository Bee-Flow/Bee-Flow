import { Bot, Sparkles } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { CHIP, CHIP_ERROR, CHIP_SUCCESS, CHIP_WARNING } from '@/components/shared/adminUi';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { GitHubSyncDetail } from './githubSync.types';

/** A sync state's chip. */
const statusChip = (status: string) => (status === 'synced' ? CHIP_SUCCESS : status === 'pending' ? CHIP_WARNING : status === 'error' ? CHIP_ERROR : CHIP);

/** The per-resource sync states, newest sync info and any error message. */
export function GitHubSyncDetails({ details }: { details: GitHubSyncDetail[] }) {
    const { t } = useTranslation();
    return (
        <div className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
            <div className="max-h-72 overflow-y-auto">
                {details.length === 0 ? (
                    <p className={cx('m-0 p-4 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('integ.git_hub_sync_no_sync_data_yet_push_to_github_to_get', 'No sync data yet. Push to GitHub to get started.')}</p>
                ) : details.map(item => (
                    <div key={item.id} className="border-b border-[var(--ui-border)] px-4 py-2.5 last:border-0">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2.5 min-w-0">
                                {item.resource_type === 'agent'
                                    ? <Bot className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                                    : <Sparkles className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                                }
                                <div className="min-w-0">
                                    <span className={cx('block truncate font-medium text-[var(--ui-text)]', TEXT_SM)}>
                                        {item.resource_type}/{item.resource_id.substring(0, 8)}
                                    </span>
                                    {item.last_synced_at && (
                                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>
                                            {new Date(item.last_synced_at).toLocaleString()}
                                        </span>
                                    )}
                                </div>
                            </div>
                            <span className={`${statusChip(item.sync_status)} flex-shrink-0`}>
                                {item.sync_status}
                            </span>
                        </div>
                        {item.sync_status === 'error' && item.error_message && (
                            <p className={cx('m-0 ml-6 mt-1.5 break-words text-[var(--ui-danger)]', TEXT_XS)}>
                                {item.error_message}
                            </p>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}
