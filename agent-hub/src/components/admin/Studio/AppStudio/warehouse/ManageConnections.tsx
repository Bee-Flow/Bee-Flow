import { ExternalLink, RefreshCw } from 'lucide-react';
import { settingsPathForTab } from '@/authedApp/settingsRoutes';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';

interface Props {
    query: { isFetching: boolean; refetch: () => Promise<unknown> };
    named?: boolean;
}

/** Keep the source draft open. Only the settings page handles account sign-in. */
export default function ManageConnections({ query, named = false }: Props) {
    const { t } = useTranslation();
    const settings = settingsPathForTab('integrations') + (named ? '#named-connections' : '');
    return (
        <div className="studio-connection-tools">
            <a href={settings} target="_blank" rel="noopener noreferrer">
                {t('studio_workspace.manage_connections', 'Manage connections')}
                <ExternalLink size={14} aria-hidden />
                <span className="sr-only">{t('studio_workspace.new_tab', 'Opens in a new tab')}</span>
            </a>
            <Button icon={RefreshCw} size="sm" variant="ghost" busy={query.isFetching} onClick={() => { void query.refetch(); }}>
                {t('studio_workspace.reload_connections', 'Refresh list')}
            </Button>
        </div>
    );
}
