import { GitBranch, Settings, Unlink, ExternalLink } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { CHIP, CHIP_SUCCESS } from '@/components/shared/adminUi';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { GitHubSyncConfig, GitHubSyncOverview } from './githubSync.types';

interface GitHubRepoCardProps {
    config: GitHubSyncConfig;
    overview: GitHubSyncOverview | null | undefined;
    /** Editing checks the repository with the viewer's own GitHub token; false without one. */
    canEdit?: boolean;
    onEdit: () => void;
    onDisconnect: () => void;
}

const ICON_LINK = cx('inline-flex size-[var(--ui-height-control)] items-center justify-center rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING);

/** The connected repository with its edit and disconnect buttons and the sync counters. */
export function GitHubRepoCard({ config, overview, canEdit = true, onEdit, onDisconnect }: GitHubRepoCardProps) {
    const { t } = useTranslation();
    const stats = overview ? [
        { label: t('admin_connections.gh_stat_synced', 'Synced'), value: overview.synced, tone: 'text-[var(--success-ink)]' },
        { label: t('admin_connections.gh_stat_pending', 'Pending'), value: overview.pending, tone: 'text-[var(--warning-ink)]' },
        { label: t('admin_connections.gh_stat_errors', 'Errors'), value: overview.error, tone: 'text-[var(--error-ink)]' },
        { label: t('admin_connections.gh_stat_total', 'Total'), value: overview.total, tone: 'text-[var(--ui-text-muted)]' },
    ] : [];
    return (
        <div className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]">
            <div className="flex items-center justify-between gap-3 p-5">
                <div className="flex min-w-0 items-center gap-4">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                        <GitBranch className="size-5 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="m-0 truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                                {config.repoOwner}/{config.repoName}
                            </h3>
                            <span className={CHIP_SUCCESS}>{t('integ.git_hub_sync_connected', 'Connected')}</span>
                        </div>
                        <p className={cx('m-0 mt-0.5 flex items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            <GitBranch className="size-3.5" aria-hidden="true" />
                            {config.branch}
                            {config.autoSync && <span className={`${CHIP} ml-1`}>{t('integ.git_hub_sync_auto_sync_2', 'auto-sync')}</span>}
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    <a
                        href={`https://github.com/${config.repoOwner}/${config.repoName}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={ICON_LINK}
                        title={t('integ.git_hub_sync_open_in_github', 'Open in GitHub')}
                        aria-label={t('integ.git_hub_sync_open_in_github', 'Open in GitHub')}
                    >
                        <ExternalLink className="size-4" aria-hidden="true" />
                    </a>
                    <IconButton icon={Settings} label={t('integ.git_hub_sync_edit_configuration', 'Edit configuration')} onClick={onEdit} disabled={!canEdit} />
                    <IconButton icon={Unlink} label={t('integ.git_hub_sync_disconnect', 'Disconnect')} onClick={onDisconnect} />
                </div>
            </div>

            {stats.length > 0 && (
                <div className="grid grid-cols-4 divide-x divide-[var(--ui-border)] border-t border-[var(--ui-border)]">
                    {stats.map(s => (
                        <div key={s.label} className="p-3.5 text-center">
                            <div className="text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{s.value}</div>
                            <div className={cx('mt-0.5', TEXT_XS, s.tone)}>{s.label}</div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
