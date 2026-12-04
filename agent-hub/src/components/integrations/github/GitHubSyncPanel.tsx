import { GitBranch, FolderGit2, ArrowRight } from 'lucide-react';
import { GitHubConfigForm } from './GitHubConfigForm';
import { GitHubRepoCard } from './GitHubRepoCard';
import type { GitHubSyncConfig } from './githubSync.types';
import { GitHubSyncActions } from './GitHubSyncActions';
import { GitHubSyncDetails } from './GitHubSyncDetails';
import { useGitHubSync } from './useGitHubSync';
import NavLink from '@/components/shell/NavLink';
import { ALERT_INFO, DASHED, SECONDARY_BTN } from '@/components/shared/adminUi';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { PermissionUser } from '@/hooks/usePermissionCheck';
import { useTranslation } from '@/hooks/useTranslation';

interface GitHubSyncPanelProps {
    user: PermissionUser | null | undefined;
}

/** Where a member links their own GitHub account. */
const CONNECTIONS_HREF = '/app/settings/integrations';

function openConnections() {
    try {
        window.history.pushState({}, '', CONNECTIONS_HREF);
        window.dispatchEvent(new PopStateEvent('popstate'));
    } catch {
        window.location.href = CONNECTIONS_HREF;
    }
}

/** The link to Settings > Connections, where the viewer connects their own GitHub account. */
function ConnectionsLink() {
    const { t } = useTranslation();
    return (
        <NavLink href={CONNECTIONS_HREF} onNavigate={openConnections} className={`${SECONDARY_BTN} [text-decoration:none]!`}>
            {t('admin_connections.target_connections', 'Settings › Connections')}
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
        </NavLink>
    );
}

/** No sync and no personal GitHub link: nothing can be set up until the viewer connects GitHub. */
function NotConnected() {
    const { t } = useTranslation();
    return (
        <div className={`${DASHED} flex-col items-center text-center py-6`}>
            <GitBranch className="size-8 text-[var(--ui-text-muted)]" aria-hidden="true" />
            <p className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('integ.git_hub_sync_github_not_connected', 'GitHub Not Connected')}</p>
            <p className={cx('m-0 max-w-md text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin_connections.gh_connect_first', 'Pushing to GitHub uses your own GitHub account. Connect it in Settings › Connections, then come back here to set up the sync.')}
            </p>
            <ConnectionsLink />
        </div>
    );
}

/**
 * A sync is configured but the viewer has no GitHub link of their own: the
 * sync shows and can be disconnected, pushing and editing wait for a link
 * (the server pushes with the caller's own token).
 */
function NeedsPersonalToken() {
    const { t } = useTranslation();
    return (
        <div className={ALERT_INFO} role="note">
            <GitBranch className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
                <span>{t('admin_connections.gh_needs_token', 'Pushing to GitHub uses your own GitHub account. Connect it in Settings › Connections to push or change the repository.')}</span>
                <div><ConnectionsLink /></div>
            </div>
        </div>
    );
}

function SetUpCard({ onConfigure }: { onConfigure: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-6 text-center">
            <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                <FolderGit2 className="size-6 text-[var(--ui-text-muted)]" aria-hidden="true" />
            </div>
            <h3 className="m-0 mb-1 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('integ.git_hub_sync_set_up_agent_sync', 'Set Up Agent Sync')}</h3>
            <p className={cx('mx-auto mb-5 mt-0 max-w-md text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('integ.git_hub_sync_choose_a_github_repository_to_store', 'Choose a GitHub repository to store your agent configurations. Every change will be tracked as a commit with full diff history.')}
            </p>
            <Button variant="primary" onClick={onConfigure}>
                {t('integ.git_hub_sync_configure_repository', 'Configure Repository')}
            </Button>
        </div>
    );
}

const GitHubSyncPanel = (_props: GitHubSyncPanelProps) => {
    const { t } = useTranslation();
    const {
        status, loading, syncing, configuring, message, details, showDetails, setShowDetails,
        repoOwner, setRepoOwner, repoName, setRepoName, branch, setBranch, autoSync, setAutoSync,
        showConfig, setShowConfig, confirmDialog,
        handleConfigure, handleDisconnect, handlePushAll, handlePushPending, fetchDetails,
    } = useGitHubSync();

    if (loading) {
        return (
            <div className="flex animate-pulse flex-col gap-4" role="status">
                <div className="h-32 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)]" />
                <div className="h-24 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)]" />
            </div>
        );
    }

    const connected = !!status?.githubConnected;
    const configured = !!status?.configured;
    return (
        <div className="flex flex-col gap-6" data-testid="github-sync-panel">
            {message && <Banner tone={message.type === 'success' ? 'success' : 'danger'} message={message.text} />}

            {!connected && !configured && <NotConnected />}
            {!connected && configured && <NeedsPersonalToken />}

            {connected && !configured && !showConfig && <SetUpCard onConfigure={() => setShowConfig(true)} />}

            {connected && showConfig && (
                <GitHubConfigForm
                    configured={configured}
                    showConfig={showConfig}
                    configuring={configuring}
                    repoOwner={repoOwner} setRepoOwner={setRepoOwner}
                    repoName={repoName} setRepoName={setRepoName}
                    branch={branch} setBranch={setBranch}
                    autoSync={autoSync} setAutoSync={setAutoSync}
                    onConfigure={handleConfigure}
                    onCancel={() => setShowConfig(false)}
                />
            )}

            {configured && !showConfig && (
                <>
                    <GitHubRepoCard
                        config={status?.config as GitHubSyncConfig}
                        overview={status?.overview}
                        canEdit={connected}
                        onEdit={() => setShowConfig(true)}
                        onDisconnect={handleDisconnect}
                    />
                    <GitHubSyncActions
                        syncing={syncing}
                        canPush={connected}
                        overview={status?.overview}
                        lastFullSync={status?.config?.lastFullSync}
                        showDetails={showDetails}
                        onPushAll={handlePushAll}
                        onPushPending={handlePushPending}
                        onToggleDetails={() => showDetails ? setShowDetails(false) : fetchDetails()}
                    />
                    {showDetails && details && <GitHubSyncDetails details={details} />}
                    <div className={ALERT_INFO}>
                        <FolderGit2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        <span>
                            {t('integ.git_hub_sync_agent_system_prompts_are_stored_as', 'Agent system prompts are stored as')} <code className={cx('rounded bg-[var(--ui-bg-subtle)] px-1 py-0.5', TEXT_SM)}>.md</code> {t('integ.git_hub_sync_files_for_clean_diffs_each_agent', 'files for clean diffs. Each agent change creates a traceable commit in your GitHub repo.')}
                        </span>
                    </div>
                </>
            )}
            {confirmDialog}
        </div>
    );
};

export default GitHubSyncPanel;
