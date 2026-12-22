import { BadgeCheck, ExternalLink, KeyRound, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import useConfirm from '../shared/useConfirm';
import toast from '../shared/Toast';
import { useRefreshMcpServer, useSetSharedMcpKey, useUninstallMcpServer, useUpdateMcpServer } from '../../api/queries/mcpLibrary';
import type { CatalogEntry, InstalledServer, UpdateInput, McpLibraryError } from '../../api/queries/mcpLibrary';
import { TranslateParams, useTranslation } from '../../hooks/useTranslation';
import AccessPicker from './AccessPicker';
import type { AccessValue } from './AccessPicker';
import { InstalledStatus } from './LibraryCards';
import { blockedText, catalogText, errorText } from './libraryText';
import { AppBadge } from './AppSupport';
import SetupGuide from './SetupGuide';
import ServerLogo from './ServerLogo';
import ToolPicker from './ToolPicker';
import { ALERT_ERROR, ALERT_WARNING, CHIP_SUCCESS, HINT } from './ui';
import SwitchRow from './SwitchRow';
import { Drawer } from '@/ui/Drawer';
import { UseMutationResult } from '@tanstack/react-query';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
    return (
        <section className="flex flex-col gap-2 border-b border-[var(--ui-border)] py-4 last:border-b-0">
            <div className="flex min-h-[var(--ui-height-control-sm)] items-center gap-2">
                <h3 className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{title}</h3>
                {aside && <span className="ml-auto">{aside}</span>}
            </div>
            {children}
        </section>
    );
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

interface ServerDrawerProps {
    server: InstalledServer;
    catalog: CatalogEntry | null;
    groups: Array<{ id: string; name: string }>;
    onClose: () => void;
}

/** Everything about one installed server, and every change an admin can make to it. */
export default function ServerDrawer({ server, catalog, groups, onClose }: ServerDrawerProps) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const update = useUpdateMcpServer();
    const refresh = useRefreshMcpServer();
    const setKey = useSetSharedMcpKey();
    const uninstall = useUninstallMcpServer();
    const keyId = useId();

    const enabledNames = server.tools.filter(tl => tl.enabled).map(tl => tl.name);
    const [tools, setTools] = useState<string[]>(enabledNames);
    const [access, setAccess] = useState<AccessValue>(server.access.mode === 'nobody' ? { mode: 'everyone', groupIds: [] } : server.access);
    const [keyOpen, setKeyOpen] = useState(false);
    const [keyValue, setKeyValue] = useState('');
    const [newTools, setNewTools] = useState<string[]>([]);

    // The server row is replaced after every save: when what is stored
    // changes, the edit state starts again from it (adjusted while rendering,
    // React's pattern for state derived from a changing prop).
    const enabledKey = enabledNames.join('\n');
    const accessKey = `${server.access.mode}:${server.access.groupIds.join(',')}`;
    const [seen, setSeen] = useState({ enabledKey, accessKey });
    if (seen.enabledKey !== enabledKey || seen.accessKey !== accessKey) {
        setSeen({ enabledKey, accessKey });
        if (seen.enabledKey !== enabledKey) setTools(enabledNames);
        if (seen.accessKey !== accessKey) setAccess(server.access.mode === 'nobody' ? { mode: 'everyone', groupIds: [] } : server.access);
    }

    const toolsDirty = !sameList(tools, enabledNames);
    const accessDirty = access.mode !== server.access.mode || access.groupIds.join(',') !== server.access.groupIds.join(',');
    const accessReady = access.mode === 'everyone' || access.groupIds.length > 0;
    const anyBusy = update.isPending || refresh.isPending || setKey.isPending || uninstall.isPending;

    const saveTools = () => update.mutate({ id: server.id, patch: { tools } }, {
        onSuccess: () => { setNewTools([]); toast.success(t('mcp_setup.drawer.saved', 'Actions saved')); },
    });
    const saveAccess = () => update.mutate({ id: server.id, patch: { access: access.mode === 'groups' ? { mode: 'groups', groupIds: access.groupIds } : { mode: 'everyone' } } }, {
        onSuccess: () => toast.success(t('mcp_library.drawer.access_saved', 'Access saved')),
    });
    const toggleRunning = (next: boolean) => update.mutate({ id: server.id, patch: { enabled: next } });
    const checkForNew = () => refresh.mutate(server.id, {
        onSuccess: (res) => {
            setNewTools(res.newTools);
            if (res.newTools.length === 0 && !res.changedTools?.length) toast.success(t('mcp_setup.drawer.no_new', 'No new actions'));
        },
    });
    const saveKey = () => setKey.mutate({ id: server.id, value: keyValue.trim() }, {
        onSuccess: () => { setKeyOpen(false); setKeyValue(''); setKey.reset(); toast.success(t('mcp_library.drawer.key_saved', 'Key saved')); },
    });
    const usePersonalKeys = async () => {
        const ok = await confirm({
            title: t('mcp_library.drawer.personal_confirm_title', 'Let everyone use their own key?'),
            description: t('mcp_library.drawer.personal_confirm_desc', 'The shared key stops being lent to the organisation. Members without their own key lose access until they add one.'),
            confirmLabel: t('mcp_library.drawer.personal_confirm', 'Switch to own keys'),
        });
        if (ok) update.mutate({ id: server.id, patch: { credentialMode: 'personal' } });
    };
    const remove = async () => {
        const ok = await confirm({
            title: t('mcp_library.drawer.remove_title', 'Remove {name}?', { name: server.name }),
            description: t('mcp_library.drawer.remove_desc', 'Agents lose its tools straight away, and every stored key for it, the shared key and members\' own keys, is deleted.'),
            confirmLabel: t('mcp_library.drawer.remove', 'Remove'),
            destructive: true,
        });
        if (ok) uninstall.mutate(server.id, { onSuccess: () => { toast.success(t('mcp_library.drawer.removed', '{name} removed', { name: server.name })); onClose(); } });
    };

    const mutationError = update.error || refresh.error || setKey.error || uninstall.error;
    const hasView = server.tools.some(tool => tool.hasApp);
    const topic = mutationError ? 'problem' : keyOpen ? 'key' : hasView || server.hasAppResources ? 'apps' : 'tools';
    const keyLabel = server.credential?.label && catalogText(t, server.catalogId, 'label', server.credential.label);

    return (
        <Drawer open onClose={onClose} size="wide" title={server.name}>
            <div className="flex flex-col">
                <div className="flex items-center gap-3 pb-2">
                    <ServerLogo server={{ id: server.catalogId, name: server.name, repository: catalog?.repository, homepage: catalog?.homepage }} />
                    <InstalledStatus server={server} />
                </div>
                {server.blockedByPolicy && (
                    <div className={`${ALERT_WARNING} mt-4`}>
                        <TriangleAlert size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                        <span>{blockedText(t, server.blockedReason)}</span>
                    </div>
                )}
                {mutationError && (
                    <div role="alert" className={`${ALERT_ERROR} mt-4`}>{errorText(t, mutationError)}</div>
                )}

                <Section title={t('mcp_library.drawer.status', 'Status')}>
                    <SwitchRow
                        checked={server.status === 'active'}
                        onChange={toggleRunning}
                        // Blocked by policy: switching it ON is refused, but
                        // switching it OFF must stay possible, or it would start
                        // running again by itself once the policy is relaxed.
                        disabled={anyBusy || (server.blockedByPolicy && server.status !== 'active')}
                        label={t('mcp_library.drawer.running', 'Running')}
                        description={t('mcp_library.drawer.running_desc', 'Switched off, agents lose its tools but the settings and keys stay.')}
                    />
                </Section>

                <Section title={t('mcp_library.drawer.connection', 'Connection')}>
                    <div className="flex flex-wrap items-center gap-2">
                        <code className={cx('break-all text-[var(--ui-text)]', TEXT_SM)}>{server.url}</code>
                        {server.official && <span className={CHIP_SUCCESS}><BadgeCheck size={11} aria-hidden="true" />{t('mcp_library.official', 'Official')}</span>}
                        <AppBadge detected={hasView ? 'tool' : server.hasAppResources ? 'resource' : undefined} />
                    </div>
                    {server.docsUrl && (
                        <a href={server.docsUrl} target="_blank" rel="noopener noreferrer" className={cx('inline-flex w-fit items-center gap-1 text-[var(--ui-text)] underline underline-offset-2', TEXT_SM, FOCUS_RING)}>
                            {t('mcp_library.wizard.vendor_docs', 'Vendor documentation')}<ExternalLink size={12} aria-hidden="true" />
                        </a>
                    )}
                </Section>

                {!server.blockedByPolicy && <SetupGuide key={topic} topic={topic} catalogId={server.catalogId} docsUrl={catalog?.docsUrl}
                    tools={server.tools} selected={tools.length} problem={mutationError?.code} />}

                {server.signIn && (
                    <Section title={t('mcp_setup.signin.label', 'Sign-in')}>
                        <p className={HINT}>{t('mcp_setup.signin.personal', 'Each person signs in with their own account in Settings → Connections.')}</p>
                    </Section>
                )}
                {!server.signIn && server.credentialMode !== 'none' && (
                    <Section title={t('mcp_library.drawer.key', 'Key')}>
                        <p className={cx('m-0 flex items-center gap-2 text-[var(--ui-text)]', TEXT_MD)}>
                            <KeyRound className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" />
                            {server.credentialMode === 'shared'
                                ? t('mcp_library.key.shared', 'One key for everyone')
                                : t('mcp_library.key.personal', 'Everyone uses their own key')}
                        </p>
                        <p className={HINT}>
                            {server.credentialMode === 'shared'
                                ? t('mcp_library.drawer.shared_hint', 'Stored encrypted. Every member\'s requests use it, so keep its permissions narrow.')
                                : t('mcp_library.drawer.personal_hint', 'Members add their own key under Settings → Connections; until they do, they cannot use it.')}
                        </p>
                        {keyOpen ? (
                            <div className="flex flex-col gap-2">
                                <label htmlFor={keyId} className="sr-only">{keyLabel || t('mcp_library.wizard.key', 'API key or token')}</label>
                                <TextField id={keyId} type="password" className="w-full font-mono" value={keyValue} autoComplete="new-password" spellCheck={false}
                                    onChange={e => setKeyValue(e.target.value)} placeholder={keyLabel || t('mcp_library.wizard.key_placeholder', 'Paste the key')} />
                                <div className="flex gap-2">
                                    <Button variant="primary" busy={setKey.isPending} onClick={saveKey} disabled={!keyValue.trim() || anyBusy}>
                                        {t('mcp_library.drawer.check_and_save', 'Check and save')}
                                    </Button>
                                    <Button variant="secondary" onClick={() => { setKeyOpen(false); setKeyValue(''); }}>
                                        {t('mcp_library.drawer.cancel', 'Cancel')}
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-wrap gap-2">
                                <Button variant="secondary" onClick={() => setKeyOpen(true)} disabled={anyBusy}>
                                    {server.credentialMode === 'shared'
                                        ? t('mcp_library.drawer.replace_key', 'Replace key')
                                        : t('mcp_library.drawer.share_a_key', 'Use one key for everyone')}
                                </Button>
                                {server.credentialMode === 'shared' && (
                                    <Button variant="ghost" onClick={usePersonalKeys} disabled={anyBusy}>
                                        {t('mcp_library.drawer.personal_confirm', 'Switch to own keys')}
                                    </Button>
                                )}
                            </div>
                        )}
                    </Section>
                )}

                <Section title={t('mcp_library.access.label', 'Who can use it')}>
                    <AccessPicker value={access} onChange={setAccess} groups={groups} disabled={anyBusy} />
                    {accessDirty && (
                        <div>
                            <Button variant="primary" onClick={saveAccess} disabled={!accessReady || anyBusy}>
                                {t('mcp_library.drawer.save_access', 'Save access')}
                            </Button>
                        </div>
                    )}
                </Section>

                <ServerDrawerSection t={t} checkForNew={checkForNew} anyBusy={anyBusy} server={server} refresh={refresh} newTools={newTools} tools={tools} setTools={setTools} toolsDirty={toolsDirty} saveTools={saveTools} update={update} />

                <Section title={t('mcp_library.drawer.danger', 'Remove')}>
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('mcp_library.drawer.remove_hint', 'Removes the server for the whole organisation and deletes every key stored for it.')}
                    </p>
                    <div>
                        <Button variant="secondary" icon={Trash2} onClick={remove} disabled={anyBusy}>
                            {t('mcp_library.drawer.remove_button', 'Remove server')}
                        </Button>
                    </div>
                </Section>
            </div>
            {confirmDialog}
        </Drawer>
    );
}

function ServerDrawerSection({ t, checkForNew, anyBusy, server, refresh, newTools, tools, setTools, toolsDirty, saveTools, update }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; checkForNew: () => void; anyBusy: boolean; server: InstalledServer; refresh: UseMutationResult<{ server: InstalledServer; changedTools?: string[]; newTools: string[]; }, McpLibraryError, string, unknown>; newTools: string[]; tools: string[]; setTools: Dispatch<SetStateAction<string[]>>; toolsDirty: boolean; saveTools: () => void; update: UseMutationResult<InstalledServer, McpLibraryError, { id: string; patch: UpdateInput; }, unknown>; }) {
    return <Section
        title={t('mcp_setup.review.actions', 'Actions')}
        aside={(
            <Button variant="ghost" size="sm" onClick={checkForNew} disabled={anyBusy || server.blockedByPolicy}>
                <RefreshCw className={cx('size-4', refresh.isPending && 'animate-spin')} aria-hidden="true" />
                {t('mcp_setup.drawer.refresh', 'Check for new actions')}
            </Button>
        )}
    >
        {newTools.length > 0 && (
            <p className={cx('m-0 text-[var(--info-ink)]', TEXT_SM)}>
                {t('mcp_setup.drawer.added', 'New actions are available. They stay off until you switch them on.')}
            </p>
        )}
        {!!refresh.data?.changedTools?.length && (
            <p className={cx(ALERT_WARNING, 'm-0 break-words')}>
                {t('mcp_setup.check.updated', 'These actions changed and were switched off. Review them before turning them on again.')} {refresh.data.changedTools.join(', ')}
            </p>
        )}
        <ToolPicker catalogId={server.catalogId} tools={server.tools} selected={tools} onChange={setTools} disabled={anyBusy} newTools={newTools} />
        {toolsDirty && (
            <div>
                <Button variant="primary" busy={update.isPending} onClick={saveTools} disabled={tools.length === 0 || anyBusy}>
                    {t('mcp_setup.drawer.save', 'Save actions')}
                </Button>
            </div>
        )}
    </Section>;
}
