import { AppBadge } from './AppSupport';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import toast from '../shared/Toast';
import { useSetServerWideAccess } from '../../api/queries/mcpLibrary';
import type { ServerWideServer } from '../../api/queries/mcpLibrary';
import { useTranslation } from '../../hooks/useTranslation';
import AccessPicker from './AccessPicker';
import type { AccessValue } from './AccessPicker';
import { errorText, toolCount } from './libraryText';
import ServerLogo from './ServerLogo';
import { Drawer } from '@/ui/Drawer';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface ServerWideDrawerProps {
    server: ServerWideServer;
    groups: Array<{ id: string; name: string }>;
    onClose: () => void;
}

/**
 * A server the server administrator installed for every organisation. An
 * organisation admin cannot change it, only decide who in their organisation
 * uses it.
 */
export default function ServerWideDrawer({ server, groups, onClose }: ServerWideDrawerProps) {
    const { t } = useTranslation();
    const save = useSetServerWideAccess();
    const [access, setAccess] = useState<AccessValue>(server.access);
    const dirty = access.mode !== server.access.mode || access.groupIds.join(',') !== server.access.groupIds.join(',');
    const ready = access.mode !== 'groups' || access.groupIds.length > 0;

    const submit = () => save.mutate({
        serverId: server.id,
        access: access.mode === 'groups' ? { mode: 'groups', groupIds: access.groupIds } : { mode: access.mode },
    }, { onSuccess: () => { toast.success(t('mcp_library.drawer.access_saved', 'Access saved')); onClose(); } });

    return (
        <Drawer
            open
            onClose={onClose}
            size="wide"
            title={server.name}
            footer={server.available ? (
                <Button variant="primary" busy={save.isPending} onClick={submit} disabled={!dirty || !ready}>
                    {t('mcp_library.drawer.save_access', 'Save access')}
                </Button>
            ) : undefined}
        >
            <div className="flex flex-col gap-4">
                <div className="flex items-center gap-3">
                    <ServerLogo server={{ id: server.id, name: server.name, icon: server.icon }} />
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.server_wide.from_admin', 'Installed by your server administrator')}</span>
                </div>
                {server.description && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{server.description}</p>}
                <Banner
                    message={server.runsOn === 'server'
                        ? t('mcp_library.server_wide.runs_here', 'Runs on this Bee Flow server, managed by your server administrator.')
                        : t('mcp_library.server_wide.runs_remote', 'Runs at the vendor, connected by your server administrator.')}
                />
                {server.credentials.length > 0 && (
                    <p className={cx('m-0 flex items-start gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        <KeyRound className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                        {t('mcp_library.server_wide.keys', 'Each member adds their own {labels} under Settings → Connections.', { labels: server.credentials.join(', ') })}
                    </p>
                )}

                {server.available ? (
                    <section className="flex flex-col gap-2">
                        <h3 className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('mcp_library.access.label', 'Who can use it')}</h3>
                        <AccessPicker value={access} onChange={setAccess} groups={groups} allowNobody disabled={save.isPending} />
                    </section>
                ) : (
                    <Banner tone="warning" message={t('mcp_library.server_wide.not_in_plan', 'Your organisation\'s plan does not include this server. Ask your server administrator to add it.')} />
                )}
                {save.isError && <Banner tone="danger" message={errorText(t, save.error)} />}

                <section className="flex flex-col gap-2">
                    <h3 className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{toolCount(t, server.toolCount)}</h3>
                    {server.tools.length > 0 ? (
                        <ul className="custom-scrollbar m-0 max-h-[18rem] list-none divide-y divide-[var(--ui-border)] overflow-y-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
                            {server.tools.map(tl => (
                                <li key={tl.name} className="px-3 py-2">
                                    <code className={cx('break-all font-semibold text-[var(--ui-text)]', TEXT_SM)}>{tl.name}</code>
                                    {tl.hasApp && <AppBadge detected="tool" />}
                                    {tl.description && <span className={cx('mt-0.5 line-clamp-2 block text-[var(--ui-text-muted)]', TEXT_SM)}>{tl.description}</span>}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('mcp_library.server_wide.tools_later', 'Its tools appear once the first member has connected their key.')}
                        </p>
                    )}
                </section>
            </div>
        </Drawer>
    );
}
