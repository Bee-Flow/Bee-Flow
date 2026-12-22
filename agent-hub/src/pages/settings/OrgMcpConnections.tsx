import { CheckCircle2, ExternalLink } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import toast from '../../components/shared/Toast';
import { useDeleteMyMcpKey, useMyMcpServersQuery, useSaveMyMcpKey } from '../../api/queries/mcpLibrary';
import type { AvailableService, MemberServer, McpLibraryError } from '../../api/queries/mcpLibrary';
import { ExampleMessage } from '../../components/mcpLibrary/ExampleMessage';
import { FilterChip } from '@/ui/FilterChip';
import { TextField } from '@/ui/fields';
import { Button } from '@/ui/Button';
import useConfirm from '../../components/shared/useConfirm';
import { ProviderSignIn } from '../../components/mcpLibrary/ProviderSignIn';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { useTranslation } from '../../hooks/useTranslation';
import { catalogText, errorText } from '../../components/mcpLibrary/libraryText';
import SetupGuide from '../../components/mcpLibrary/SetupGuide';
import { AppBadge } from '../../components/mcpLibrary/AppSupport';
import ServerLogo from '../../components/mcpLibrary/ServerLogo';
import { ALERT_ERROR, CHIP, CHIP_SUCCESS, HINT } from '@/components/shared/adminUi';

function ConnectionHeader({ server, children }: { server: MemberServer; children?: ReactNode }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap items-center gap-3">
            <ServerLogo server={{ id: server.catalogId, name: server.name }} />
            <div className="min-w-[min(100%,10rem)] flex-1">
                <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{server.name}</div>
                <div className={cx('break-words', HINT)}>{server.host}</div>
            </div>
            {server.hasApps && <AppBadge detected="tool" />}
            {server.connected
                ? <span className={CHIP_SUCCESS}><CheckCircle2 size={11} aria-hidden="true" />
                    {server.signIn ? t('mcp_setup.signin.connected', 'Connected') : t('mcp_library.me.connected', 'Your key')}
                </span>
                : server.sharedKey
                    ? <span className={CHIP}>{t('mcp_library.me.shared', 'Organisation key')}</span>
                    : <span className={CHIP}>{t('mcp_library.me.not_connected', 'Not connected')}</span>}
            {children}
        </div>
    );
}

function ConnectionHelp({ server, open, error }: { server: MemberServer; open: boolean; error: McpLibraryError | null }) {
    const { t } = useTranslation();
    const topic = error ? 'problem' : open ? server.signIn ? 'connect' : 'key' : 'use';
    return (
        <>
            {error && <div role="alert" className={ALERT_ERROR}>{errorText(t, error)}</div>}
            {!open && <ExampleMessage richVisuals={server.richVisuals} catalogId={server.catalogId} actions={server.appActions} />}
            <SetupGuide key={topic} topic={topic} memberServerId={server.id} catalogId={server.catalogId} problem={error?.code} docsUrl={server.docsUrl} />
        </>
    );
}

function KeyInstructions({ server }: { server: MemberServer }) {
    const { t } = useTranslation();
    return (
        <>
            <p className={HINT}>
                {server.credential.help ? catalogText(t, server.catalogId, 'help', server.credential.help) : t('mcp_library.me.hint', 'Stored encrypted, only ever sent to {host}, and only used for your own requests.', { host: server.host || '' })}
                {server.credential.helpUrl && (
                    <>{' '}<a href={server.credential.helpUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-[var(--accent-primary)] hover:underline">{t('mcp_library.wizard.create_key', 'Create one')}<ExternalLink size={10} aria-hidden="true" /></a></>
                )}
            </p>
            {server.sharedKey && !server.connected && (
                <p className={HINT}>{t('mcp_library.me.shared_hint', 'Your organisation already shares a key. Add your own only if you should act with your own permissions.')}</p>
            )}
        </>
    );
}

function ServerKeyRow({ server }: { server: MemberServer }) {
    const { t } = useTranslation();
    const inputId = useId();
    const save = useSaveMyMcpKey();
    const remove = useDeleteMyMcpKey();
    const [open, setOpen] = useState(!server.connected && !server.sharedKey);
    const [value, setValue] = useState('');
    const ready = !!value.trim() && !save.isPending && !remove.isPending;

    const submit = () => save.mutate({ id: server.id, value: value.trim() }, {
        onSuccess: () => { setValue(''); save.reset(); setOpen(false); toast.success(t('mcp_library.me.saved', 'Your key for {name} is saved', { name: server.name })); },
    });

    return (
        <li className="flex flex-col gap-2 px-4 py-3">
            <ConnectionHeader server={server}>
                {!open && (
                    <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
                        {server.connected ? t('mcp_library.me.replace', 'Replace') : t('mcp_library.me.add', 'Add your key')}
                    </Button>
                )}
            </ConnectionHeader>
            {open && (
                <div className="flex flex-col items-start gap-1.5 sm:pl-11">
                    <label htmlFor={inputId} className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{catalogText(t, server.catalogId, 'label', server.credential.label)}</label>
                    <div className="flex w-full flex-wrap gap-2">
                        <TextField id={inputId} type="password" className="min-w-[min(100%,10rem)] flex-1 font-mono" value={value}
                            autoComplete="new-password" spellCheck={false} onChange={e => setValue(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter' && ready) submit(); }} />
                        <Button variant="primary" size="sm" onClick={submit} disabled={!ready} busy={save.isPending}>
                            {t('mcp_library.drawer.check_and_save', 'Check and save')}
                        </Button>
                    </div>
                    <KeyInstructions server={server} />
                    {server.connected && <Button variant="ghost" size="sm" onClick={() => remove.mutate(server.id)} disabled={save.isPending} busy={remove.isPending}>
                        {t('mcp_library.me.remove', 'Remove my key')}
                    </Button>}
                </div>
            )}
            <ConnectionHelp server={server} open={open} error={save.error || remove.error} />
        </li>
    );
}

interface AccountLoginProps {
    server: MemberServer;
    open: boolean;
    pending: boolean;
    onApproved: (flowId: string) => void;
}

function AccountLogin({ server, open, pending, onApproved }: AccountLoginProps) {
    const { t } = useTranslation();
    if (server.signInAvailable === false || !server.catalogId) return (
        <p className={HINT}>{t('mcp_setup.signin.unavailable', 'Ask your server administrator to set up a public HTTPS address for Bee Flow to enable sign-in.')}</p>
    );
    if (pending) return <p role="status" className={HINT}>{t('mcp_setup.signin.saving', 'Checking your account…')}</p>;
    if (!open) return null;
    return (
        <>
            {server.credential.help && <p className={HINT}>{catalogText(t, server.catalogId, 'help', server.credential.help)}</p>}
            <ProviderSignIn catalogId={server.catalogId} name={server.name} memberServerId={server.id} onApproved={onApproved} />
        </>
    );
}

function AccountRow({ server }: { server: MemberServer }) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const save = useSaveMyMcpKey();
    const remove = useDeleteMyMcpKey();
    const [change, setChange] = useState(false);
    const open = !server.connected || change;
    const link = (flowId: string) => save.mutate({ id: server.id, flowId }, {
        onSuccess: () => { setChange(false); save.reset(); toast.success(t('mcp_setup.signin.linked', 'Connected to {name}', { name: server.name })); },
    });
    const disconnect = async () => {
        const ok = await confirm({
            title: t('mcp_setup.signin.remove_title', 'Disconnect your {name} account?', { name: server.name }),
            description: t('mcp_setup.signin.remove_hint', 'This removes your connection from Bee Flow. You can also revoke access in your account settings at the provider.'),
            confirmLabel: t('mcp_setup.signin.remove', 'Disconnect'), destructive: true,
        });
        if (ok) remove.mutate(server.id, { onSuccess: () => { setChange(false); save.reset(); } });
    };
    return (
        <li className="flex flex-col gap-2 px-4 py-3">
            {confirmDialog}
            <ConnectionHeader server={server} />
            <AccountLogin server={server} open={open} pending={save.isPending} onApproved={link} />
            {server.connected && !save.isPending && <div className="flex flex-wrap gap-2">
                {server.signInAvailable !== false && <Button variant="secondary" size="sm" onClick={() => { save.reset(); setChange(!change); }} disabled={remove.isPending}>
                    {change ? t('mcp_setup.signin.keep', 'Keep current account') : t('mcp_setup.signin.reconnect', 'Sign in again')}
                </Button>}
                {!change && <Button variant="ghost" size="sm" busy={remove.isPending} onClick={disconnect}>
                    {t('mcp_setup.signin.remove', 'Disconnect')}
                </Button>}
            </div>}
            <ConnectionHelp server={server} open={open} error={save.error || remove.error} />
        </li>
    );
}

function AvailableRow({ server }: { server: AvailableService }) {
    const { t } = useTranslation();
    return (
        <li className="flex flex-col gap-2 px-4 py-3">
            <div className="flex flex-wrap items-center gap-3">
                <ServerLogo server={{ id: server.catalogId, name: server.name }} />
                <div className="min-w-[min(100%,10rem)] flex-1">
                    <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{server.name}</div>
                    <div className={cx('break-words text-[var(--ui-text-muted)]', TEXT_SM)}>{catalogText(t, server.catalogId, 'description', server.description)}</div>
                </div>
                {server.hasApps && <AppBadge detected="tool" />}
                <span className={CHIP_SUCCESS}><CheckCircle2 size={11} aria-hidden="true" />{t('mcp_setup.me.ready', 'No key needed')}</span>
            </div>
            <ExampleMessage richVisuals={server.richVisuals} catalogId={server.catalogId} actions={server.appActions} />
            <SetupGuide topic={server.hasApps ? 'apps' : 'use'} memberServerId={server.id} catalogId={server.catalogId} docsUrl={server.docsUrl} />
        </li>
    );
}

/** Settings → Connections. Only the services this member may use. */
export default function OrgMcpConnections() {
    const { t } = useTranslation();
    const query = useMyMcpServersQuery();
    const servers = query.data ?? [];
    const [apps, setApps] = useState(false);
    const interactive = servers.filter(server => server.hasApps);
    const shown = apps && interactive.length ? interactive : servers;
    if (servers.length === 0) return null;
    return (
        <div className="space-y-1.5">
            <p className="text-[length:var(--ui-text-xs)] font-medium px-1 mb-2 text-[var(--text-muted)]">
                {t('mcp_library.me.title', 'MCP servers from your organisation')}
            </p>
            {interactive.length > 0 && <FilterChip label={t('mcp_setup.filter.apps', 'MCP Apps')} count={interactive.length} selected={apps} onChange={setApps} />}
            <ul className="m-0 p-0 list-none rounded-xl overflow-hidden border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] divide-y divide-[var(--border-subtle)]">
                {shown.map(s => {
                    if (!('credential' in s)) return <AvailableRow key={s.id} server={s} />;
                    return s.signIn ? <AccountRow key={s.id} server={s} /> : <ServerKeyRow key={s.id} server={s} />;
                })}
            </ul>
        </div>
    );
}
