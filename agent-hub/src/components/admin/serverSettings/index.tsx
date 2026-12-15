import { useId, useMemo, useState } from 'react';
import { RefreshCw, RotateCw } from 'lucide-react';
import { useServerSettings, type ServerSettings } from '@/api/queries/serverSettings';
import Spinner from '@/components/shared/Spinner';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { tabId, tabPanelId, Tabs } from '@/ui/Tabs';
import { Advanced, start, type Criteria } from './Advanced';
import { McpAccessPanel } from './McpAccessPanel';
import { Basics } from './Basics';
import { catalogue, type Item } from './catalogue';
import { SettingEditor } from './SettingEditor';
import { useBasicSettings } from './useBasicSettings';

type View = 'basic' | 'advanced';
export interface LoadedProps {
    data: ServerSettings;
    refresh: () => Promise<ServerSettings | undefined>;
    refreshing: boolean;
    failed: boolean;
}

function usePanel({ data, refresh }: LoadedProps) {
    const { t } = useTranslation();
    const [view, setView] = useState<View>('basic');
    const [criteria, setCriteria] = useState(start);
    // Keep the revision the administrator saw, even when a refresh finishes during an edit.
    const [editing, select] = useState<(Item & { revision: number }) | null>(null);
    const [notice, setNotice] = useState('');
    const items = useMemo(() => catalogue(data, t), [data, t]);
    const pending = data.settings.filter(row => row.pending).length;
    const saved = (needsRestart: boolean) => {
        setNotice(t(needsRestart ? 'server_settings.basic.saved_pending' : 'server_settings.basic.saved'));
        select(null);
    };
    const basic = useBasicSettings(data, refresh, saved);
    const set = (next: Criteria) => { setNotice(''); setCriteria(next); };
    function navigate(next: View, criteria: Criteria = start) {
        setView(next);
        set(criteria);
    }
    function edit(item: Item) {
        setNotice('');
        select({ ...item, revision: data.revision });
    }
    async function refreshDraft() {
        const updated = await refresh();
        const setting = updated?.settings.find(row => row.name === editing?.name);
        if (!editing || !updated || !setting) return false;
        select({ ...editing, setting, revision: updated.revision });
        return true;
    }
    return {
        items, edit, editing, pending, view, navigate, criteria, set, saved, notice, setNotice, refreshDraft,
        close: () => select(null),
        basic: {
            ...basic,
            choose: (...args: Parameters<typeof basic.choose>) => { setNotice(''); basic.choose(...args); },
        },
    };
}

function LoadedPanel(props: LoadedProps) {
    const { t } = useTranslation();
    const prefix = useId();
    const panel = usePanel(props);
    const { editing, basic, view, navigate, pending } = panel;
    const dirty = basic.changes.length > 0;
    return (
        <div className="flex min-w-0 flex-col gap-5 text-[var(--ui-text)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Tabs idPrefix={prefix} label={t('server_settings.title')} value={view} onChange={v => navigate(v, panel.criteria.scope ? start : panel.criteria)}
                    items={[
                        { id: 'basic', label: t('server_settings.basic.tab'), dot: dirty ? t('server_settings.basic.unsaved') : undefined },
                        { id: 'advanced', label: t('server_settings.advanced') },
                    ]} />
                <div className="ml-auto flex items-center gap-1">
                    {view === 'basic' && pending > 0 && <Button variant="ghost" size="sm" icon={RotateCw}
                        onClick={() => navigate('advanced', { ...start, filter: 'pending' })}>
                        {t('server_settings.pending_count', { count: pending })}
                    </Button>}
                    <IconButton label={t('server_settings.refresh')} icon={RefreshCw} disabled={props.refreshing || basic.busy}
                        onClick={() => { panel.setNotice(''); void props.refresh(); }} />
                </div>
            </div>
            {props.failed && !(view === 'basic' && basic.conflict) && <Banner tone="danger" message={t('server_settings.refresh_error')} />}
            {dirty && view === 'advanced' && <Banner message={t('server_settings.basic.draft')} />}
            {panel.notice && <Banner tone="success" message={panel.notice} onDismiss={() => panel.setNotice('')} />}
            <div role="tabpanel" id={tabPanelId(prefix, view)} aria-labelledby={tabId(prefix, view)}>
                {view === 'basic'
                    ? <Basics state={basic} details={scope => navigate('advanced', { ...start, scope })} />
                    : <Advanced items={panel.items} criteria={panel.criteria} set={panel.set} edit={panel.edit} />}
            </div>
            {editing?.setting && <SettingEditor key={editing.name} setting={editing.setting} revision={editing.revision}
                detail={editing.detail} refreshSeconds={props.data.refreshSeconds} close={panel.close} saved={panel.saved} reload={panel.refreshDraft} />}
        </div>
    );
}

export default function ServerSettingsPanel({ mcp = false }: { mcp?: boolean }) {
    const { t } = useTranslation();
    const query = useServerSettings();
    if (query.isPending) return <Spinner label={t('server_settings.loading')} />;
    if (!query.data) return <Banner tone="danger" message={t('server_settings.load_error')}
        action={<Button onClick={() => void query.refetch()}>{t('server_settings.retry')}</Button>} />;
    const Panel = mcp ? McpAccessPanel : LoadedPanel;
    return <Panel data={query.data} failed={query.isRefetchError} refreshing={query.isFetching}
        refresh={async () => {
            const result = await query.refetch();
            return result.isSuccess ? result.data : undefined;
        }} />;
}
