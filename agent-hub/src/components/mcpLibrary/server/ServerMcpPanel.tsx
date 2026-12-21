import { AppBadge } from '../AppSupport';
import { CloudOff, Globe, Plus, Server } from 'lucide-react';
import { useState } from 'react';
import { useServerMcpQuery } from '@/api/queries/serverMcp';
import { useTranslation } from '@/hooks/useTranslation';
import { errorText, toolCount } from '../libraryText';
import ServerLogo from '../ServerLogo';
import { CARD_BUTTON, CHIP, DASHED, SECTION_TITLE } from '../ui';
import PolicyCard from './PolicyCard';
import ServerAdminDrawer from './ServerAdminDrawer';
import ServerInstallModal from './ServerInstallModal';
import ServerStatus from './ServerStatus';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

const GRID = 'grid grid-cols-1 @[34rem]/mcplib:grid-cols-2 @[60rem]/mcplib:grid-cols-3 gap-3';

/**
 * The server administrator's half of the MCP library: the policy for
 * organisation admins, and the servers installed for every organisation.
 */
export default function ServerMcpPanel() {
    const { t } = useTranslation();
    const query = useServerMcpQuery();
    const [installing, setInstalling] = useState(false);
    const [openId, setOpenId] = useState<string | null>(null);
    const servers = query.data ?? [];
    const open = openId ? servers.find(s => s.id === openId) || null : null;

    return (
        <div className="flex flex-col gap-8">
            <PolicyCard />

            <section className="flex flex-col gap-3" aria-labelledby="mcplib-server-installed">
                <div className="flex items-center gap-3">
                    <h3 id="mcplib-server-installed" className={SECTION_TITLE}>
                        <span>{t('mcp_library.server.installed', 'Installed for every organisation')}</span>
                    </h3>
                    <Button variant="primary" icon={Plus} className="ml-auto" onClick={() => setInstalling(true)}>
                        {t('mcp_library.server.install', 'Install a server')}
                    </Button>
                </div>
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('mcp_library.server.installed_hint', 'Each organisation then decides in its own library who uses them. On a plan with an integration list, add the server to the plan first.')}
                </p>

                {query.isLoading && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.loading', 'Loading the MCP library…')}</p>}
                {query.isError && (
                    <div role="alert" className={DASHED}>
                        <CloudOff className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                        <div>
                            <p className={cx('m-0 text-[var(--ui-text)]', TEXT_MD)}>{errorText(t, query.error)}</p>
                            <Button variant="secondary" size="sm" className="mt-2" onClick={() => query.refetch()}>{t('mcp_library.retry', 'Try again')}</Button>
                        </div>
                    </div>
                )}
                {query.isSuccess && servers.length === 0 && (
                    <EmptyState icon={Server} message={t('mcp_library.server.empty', 'No server-wide MCP servers. Organisations can still add remote servers themselves, as far as the policy above allows.')} />
                )}
                {servers.length > 0 && (
                    <div className={GRID}>
                        {servers.map(s => (
                            <button key={s.id} type="button" className={CARD_BUTTON} onClick={() => setOpenId(s.id)} aria-label={t('mcp_library.card.open', 'Open {name}', { name: s.name })}>
                                <div className="flex items-start gap-3 w-full">
                                    <ServerLogo server={{ id: s.id, name: s.name, icon: s.icon }} />
                                    <div className="min-w-0 flex-1">
                                        <div className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>{s.name}</div>
                                        <div className={cx('mt-0.5 line-clamp-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{s.description}</div>
                                    </div>
                                    <ServerStatus server={s} />
                                </div>
                                <div className="mt-auto flex flex-wrap gap-1.5 w-full">
                                    <span className={CHIP}>{toolCount(t, (s.tools_cache || []).length)}</span>
                                    {s.tools_cache?.some(tool => tool.ui?.resourceUri) && <AppBadge detected="tool" />}
                                    <span className={CHIP}>
                                        {s.transport === 'http'
                                            ? <><Globe size={11} aria-hidden="true" />{t('mcp_library.runs_on.remote', 'Remote')}</>
                                            : <><Server size={11} aria-hidden="true" />{t('mcp_library.runs_on.server', 'Runs on this server')}</>}
                                    </span>
                                </div>
                            </button>
                        ))}
                    </div>
                )}
            </section>

            {installing && <ServerInstallModal installed={servers} onClose={() => setInstalling(false)} />}
            {open && <ServerAdminDrawer key={open.id} server={open} onClose={() => setOpenId(null)} />}
        </div>
    );
}
