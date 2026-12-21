import { AppBadge } from '../AppSupport';
import { KeyRound, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import toast from '../../shared/Toast';
import useConfirm from '../../shared/useConfirm';
import { useRefreshServerMcp, useRemoveServerMcp, useToggleServerMcp } from '@/api/queries/serverMcp';
import type { ServerMcpServer } from '@/api/queries/serverMcp';
import { useTranslation } from '@/hooks/useTranslation';
import { errorText, toolCount } from '../libraryText';
import ServerLogo from '../ServerLogo';
import { ALERT_ERROR, ALERT_INFO } from '../ui';
import SwitchRow from '../SwitchRow';
import { Drawer } from '@/ui/Drawer';
import ServerStatus from './ServerStatus';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';

/** One server-wide server, for the server administrator. */
export default function ServerAdminDrawer({ server, onClose }: { server: ServerMcpServer; onClose: () => void }) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const toggle = useToggleServerMcp();
    const refresh = useRefreshServerMcp();
    const remove = useRemoveServerMcp();
    const busy = toggle.isPending || refresh.isPending || remove.isPending;
    const tools = server.tools_cache || [];
    const creds = server.required_credentials || [];
    const runs = server.transport === 'http' ? server.url : [server.command, ...(server.args || [])].filter(Boolean).join(' ');
    const err = toggle.error || refresh.error || remove.error;

    const doRemove = async () => {
        const ok = await confirm({
            title: t('mcp_library.drawer.remove_title', 'Remove {name}?', { name: server.name }),
            description: t('mcp_library.server.remove_desc', 'Every organisation loses its tools straight away.'),
            confirmLabel: t('mcp_library.drawer.remove', 'Remove'),
            destructive: true,
        });
        if (ok) remove.mutate(server.id, { onSuccess: () => { toast.success(t('mcp_library.drawer.removed', '{name} removed', { name: server.name })); onClose(); } });
    };

    return (
        <Drawer open onClose={onClose} size="wide" title={server.name}>
            <div className="flex flex-col gap-4">
                <div className="flex items-center gap-3">
                    <ServerLogo server={{ id: server.id, name: server.name, icon: server.icon }} />
                    <ServerStatus server={server} />
                </div>
                {err && <div role="alert" className={ALERT_ERROR}>{errorText(t, err)}</div>}
                {server.status === 'error' && server.error && (
                    <div className={ALERT_ERROR}>
                        <TriangleAlert size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                        <span className="break-words">{server.error}</span>
                    </div>
                )}
                <SwitchRow
                    checked={server.enabled}
                    onChange={next => toggle.mutate({ id: server.id, enabled: next })}
                    disabled={busy}
                    label={t('mcp_library.server.enabled', 'Available to organisations')}
                    description={t('mcp_library.server.enabled_desc', 'Off removes its tools from every organisation without uninstalling it.')}
                />
                <section className="flex flex-col gap-1.5">
                    <h3 className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{server.transport === 'http' ? t('mcp_library.server.address', 'Address') : t('mcp_library.server.command', 'Command')}</h3>
                    <code className={cx('break-all text-[var(--ui-text)]', TEXT_SM)}>{runs}</code>
                </section>
                {creds.length > 0 && (
                    <div className={ALERT_INFO}>
                        <KeyRound size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                        <span>{t('mcp_library.server.member_keys', 'Members add their own {labels} under Settings → Connections.', { labels: creds.map(c => c.label || c.key).join(', ') })}</span>
                    </div>
                )}
                <section className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-2">
                        <h3 className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{toolCount(t, tools.length)}</h3>
                        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => refresh.mutate(server.id, { onSuccess: () => toast.success(t('mcp_library.server.refreshed', 'Tools refreshed')) })} disabled={busy}>
                            <RefreshCw className={cx('size-4', refresh.isPending && 'animate-spin')} aria-hidden="true" />
                            {t('mcp_library.server.refresh', 'Refresh tools')}
                        </Button>
                    </div>
                    {tools.length > 0 ? (
                        <ul className="custom-scrollbar m-0 max-h-[20rem] list-none divide-y divide-[var(--ui-border)] overflow-y-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
                            {tools.map(tl => (
                                <li key={tl.name} className="px-3 py-2">
                                    <code className={cx('break-all font-semibold text-[var(--ui-text)]', TEXT_SM)}>{tl.name}</code>
                                    {tl.ui?.resourceUri && <AppBadge detected="tool" />}
                                    {tl.description && <span className={cx('mt-0.5 line-clamp-2 block text-[var(--ui-text-muted)]', TEXT_SM)}>{tl.description}</span>}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.server_wide.tools_later', 'Its tools appear once the first member has connected their key.')}</p>
                    )}
                </section>
                <div>
                    <Button variant="secondary" icon={Trash2} onClick={doRemove} disabled={busy}>
                        {t('mcp_library.drawer.remove_button', 'Remove server')}
                    </Button>
                </div>
            </div>
            {confirmDialog}
        </Drawer>
    );
}
