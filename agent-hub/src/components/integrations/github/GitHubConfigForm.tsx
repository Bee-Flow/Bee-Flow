import { Settings, Check } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import SwitchRow from '@/components/mcpLibrary/SwitchRow';

interface GitHubConfigFormProps {
    configured: boolean | undefined;
    showConfig: boolean;
    configuring: boolean;
    repoOwner: string;
    setRepoOwner: (value: string) => void;
    repoName: string;
    setRepoName: (value: string) => void;
    branch: string;
    setBranch: (value: string) => void;
    autoSync: boolean;
    setAutoSync: (value: boolean) => void;
    onConfigure: () => void;
    onCancel: () => void;
}

/** The repository form: owner, name, branch and the auto-sync switch. */
export function GitHubConfigForm({ configured, showConfig, configuring, repoOwner, setRepoOwner, repoName, setRepoName, branch, setBranch, autoSync, setAutoSync, onConfigure, onCancel }: GitHubConfigFormProps) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-5">
            <h3 className="m-0 flex items-center gap-2 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                <Settings className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" />
                {t('integ.git_hub_sync_repository_configuration', 'Repository Configuration')}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                    <label className={cx('mb-1.5 block font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('integ.git_hub_sync_repository_owner', 'Repository Owner')}</label>
                    <TextField
                        type="text"
                        value={repoOwner}
                        onChange={e => setRepoOwner(e.target.value)}
                        placeholder={t('integ.git_hub_sync_your_username', 'your-username')}
                        className="w-full"
                    />
                </div>
                <div>
                    <label className={cx('mb-1.5 block font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('integ.git_hub_sync_repository_name', 'Repository Name')}</label>
                    <TextField
                        type="text"
                        value={repoName}
                        onChange={e => setRepoName(e.target.value)}
                        placeholder={t('integ.git_hub_sync_beeflow_agents', 'beeflow-agents')}
                        className="w-full"
                    />
                </div>
            </div>

            <div>
                <label className={cx('mb-1.5 block font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('integ.git_hub_sync_branch', 'Branch')}</label>
                <TextField
                    type="text"
                    value={branch}
                    onChange={e => setBranch(e.target.value)}
                    placeholder={t('integ.git_hub_sync_main', 'main')}
                    className="w-full"
                />
            </div>

            <SwitchRow
                checked={autoSync}
                onChange={setAutoSync}
                label={t('integ.git_hub_sync_auto_sync', 'Auto-sync')}
                description={t('integ.git_hub_sync_automatically_push_changes_when_agents', 'Automatically push changes when agents are modified')}
            />

            <div className="flex gap-3 pt-2">
                <Button variant="primary" icon={configuring ? undefined : Check} busy={configuring} onClick={onConfigure}>
                    {configured ? t('admin_connections.gh_update_config', 'Update Configuration') : t('admin_connections.gh_connect_repo', 'Connect Repository')}
                </Button>
                {(configured || showConfig) && (
                    <Button variant="ghost" onClick={onCancel}>
                        {t('integ.git_hub_sync_cancel', 'Cancel')}
                    </Button>
                )}
            </div>
        </div>
    );
}
