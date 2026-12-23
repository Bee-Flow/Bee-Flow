import { CheckCircle2, Package } from 'lucide-react';
import { useMemo, useState } from 'react';
import Modal from '../shared/Modal';
import { useCancelMcpSignIn } from '../../api/queries/mcpSignIn';
import { useInstallMcpServer, useProbeMcpServer } from '../../api/queries/mcpLibrary';
import type { CatalogEntry, InstalledServer, McpTool, ProbeInput } from '../../api/queries/mcpLibrary';
import { useTranslation } from '../../hooks/useTranslation';
import AccessPicker from './AccessPicker';
import type { AccessValue } from './AccessPicker';
import { ConnectStep, ReviewSummary } from './InstallSteps';
import type { ConnectDraft } from './InstallSteps';
import { nOf } from '../admin/Studio/KnowledgeStudio/plural';
import { accessSummary, errorText, isReadOnly } from './libraryText';
import { actionTitle } from './actionTitle';
import ToolPicker from './ToolPicker';
import { ALERT_ERROR, ALERT_WARNING } from './ui';
import SetupGuide from './SetupGuide';
import { AppBadge } from './AppSupport';
import { ExampleMessage } from './ExampleMessage';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/** A heading of one part of a wizard step. */
const STEP_HEADING = cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD);

interface InstallWizardProps {
    /** A library entry, or null for "connect another server" by address. */
    entry: CatalogEntry | null;
    richVisuals?: boolean;
    groups: Array<{ id: string; name: string }>;
    onClose: () => void;
    /** After a successful install, to open the new server's details. */
    onOpenInstalled?: (server: InstalledServer) => void;
}

type Step = 1 | 2 | 3 | 4;

function draftFor(entry: CatalogEntry | null): ConnectDraft {
    return {
        name: '',
        url: entry && !entry.selfHosted && !entry.organizationUrl ? entry.url : '',
        authStyle: entry ? entry.authStyle : 'none',
        header: '',
        credential: '',
        credentialMode: 'personal',
    };
}

/**
 * Add an MCP server in three steps: connect (and prove it answers), choose
 * the tools, choose who may use it. Nothing is stored until the final
 * Install; the connection check stores nothing either.
 */
export default function InstallWizard({ entry, groups, onClose, onOpenInstalled, richVisuals }: InstallWizardProps) {
    const { t } = useTranslation();
    const [step, setStep] = useState<Step>(1);
    const [draft, setDraft] = useState<ConnectDraft>(() => draftFor(entry));
    const [selected, setSelected] = useState<string[]>([]);
    const [access, setAccess] = useState<AccessValue>({ mode: groups.length ? 'groups' : 'everyone', groupIds: [] });
    const [installed, setInstalled] = useState<InstalledServer | null>(null);
    const probeMutation = useProbeMcpServer();
    const installMutation = useInstallMcpServer();

    const cancelSignIn = useCancelMcpSignIn();
    const needsKey = !entry?.signIn && (entry ? entry.authStyle !== 'none' : draft.authStyle !== 'none');

    // What the connection check is about. Change any of it and the check
    // has to run again: a result for another address or key proves nothing.
    const request: ProbeInput = useMemo(() => {
        const r: ProbeInput = {};
        if (entry) r.catalogId = entry.id;
        if (entry?.signIn && draft.flowId) r.flowId = draft.flowId;
        if (!entry || entry.selfHosted || entry.organizationUrl) r.url = draft.url.trim();
        if (!entry) r.auth = draft.authStyle === 'header' ? { style: 'header', header: draft.header.trim() } : { style: draft.authStyle };
        if (needsKey && draft.credential.trim()) r.credential = draft.credential.trim();
        return r;
    }, [entry, draft.url, draft.authStyle, draft.header, draft.credential, draft.flowId, needsKey]);
    const last = probeMutation.variables;
    const current = last && last.catalogId === request.catalogId && last.url === request.url && last.credential === request.credential
        && last.auth?.style === request.auth?.style && last.auth?.header === request.auth?.header && last.flowId === request.flowId;
    const checked = (current && probeMutation.data?.tools) || null;
    const risky = checked?.filter(tool => selected.includes(tool.name) && !isReadOnly(tool)) || [];
    const failure = step === 3 ? installMutation.error : current ? probeMutation.error : null;
    const topic = failure ? 'problem' : step === 1 ? needsKey ? 'key' : 'connect' : step === 2 ? 'tools' : step === 3 ? 'access' : 'use';

    let host: string | null = entry && !entry.selfHosted ? entry.host : null;
    if (!host && draft.url) { try { host = new URL(draft.url.trim()).hostname; } catch { host = null; } }
    const name = entry ? entry.name : (draft.name.trim() || host || t('mcp_library.wizard.unnamed', 'MCP server'));

    const runCheck = () => {
        probeMutation.reset();
        probeMutation.mutate(request, {
            onSuccess: (res) => {
                setSelected(res.tools.filter(isReadOnly).map(tl => tl.name));
            },
        });
    };

    const install = () => {
        installMutation.mutate({
            ...request,
            ...(entry ? {} : { name: draft.name.trim() || undefined }),
            credentialMode: draft.credentialMode,
            tools: selected,
            review: probeMutation.data?.review,
            access: access.mode === 'groups' ? { mode: 'groups', groupIds: access.groupIds } : { mode: 'everyone' },
        }, { onSuccess: (server) => {
            setInstalled(server);
            setDraft(draftFor(entry));
            probeMutation.reset();
            installMutation.reset();
            setStep(4);
        } });
    };

    const accessReady = access.mode === 'everyone' || access.groupIds.length > 0;
    const keyReady = !needsKey || draft.credentialMode !== 'shared' || !!request.credential;
    const canNext = step === 1 ? keyReady && !!checked?.length : step === 2 ? selected.length > 0 : accessReady;
    const stepTitle = step === 1 ? t('mcp_library.wizard.step_connect', 'Connect')
        : step === 2 ? t('mcp_setup.review.actions', 'Actions')
            : step === 3 ? t('mcp_library.wizard.step_access', 'Access')
                : t('mcp_library.wizard.step_done', 'Done');
    const busy = installMutation.isPending;
    const close = () => {
        if (busy) return;
        if (draft.flowId) cancelSignIn.mutate(draft.flowId);
        onClose();
    };

    const footer = step === 4 ? (
        <>
            <Button variant="secondary" onClick={onClose}>{t('mcp_library.wizard.close', 'Close')}</Button>
            {installed && onOpenInstalled && (
                <Button variant="primary" onClick={() => onOpenInstalled(installed)}>{t('mcp_library.wizard.open_server', 'Open server')}</Button>
            )}
        </>
    ) : (
        <>
            <span className={cx('mr-auto text-[var(--ui-text-muted)]', TEXT_SM)}>
                {entry?.signIn ? t('mcp_setup.signin.install', 'Your account is linked when you install.') : t('mcp_library.wizard.nothing_saved', 'Nothing is saved until you install.')}
            </span>
            {step > 1 && (
                <Button variant="secondary" onClick={() => setStep((step - 1) as Step)} disabled={busy}>
                    {t('mcp_library.wizard.back', 'Back')}
                </Button>
            )}
            {step < 3 ? (
                <Button variant="primary" onClick={() => setStep((step + 1) as Step)} disabled={!canNext}>
                    {t('mcp_library.wizard.next', 'Next')}
                </Button>
            ) : (
                <Button variant="primary" icon={Package} busy={busy} onClick={install} disabled={!canNext}>
                    {busy ? t('mcp_library.wizard.installing', 'Installing…') : t('mcp_library.wizard.install', 'Install')}
                </Button>
            )}
        </>
    );

    return (
        <Modal
            open
            onClose={close}
            size="lg"
            className="sm:max-w-[680px]"
            disableBackdropClose={busy}
            disableEscapeClose={busy}
            title={entry ? t('mcp_library.wizard.title_entry', 'Add {name}', { name: entry.name }) : t('mcp_library.wizard.title_custom', 'Connect a server')}
            description={step < 4 ? t('mcp_library.wizard.step_of', 'Step {step} of 3 · {title}', { step, title: stepTitle }) : stepTitle}
            footer={footer}
        >
            {step === 1 && (
                <ConnectStep
                    entry={entry}
                    draft={draft}
                    onDraft={patch => setDraft(d => ({ ...d, ...patch }))}
                    onCheck={runCheck}
                    checking={probeMutation.isPending}
                    checkError={failure ? errorText(t, failure) : null}
                    checkedTools={checked}
                />
            )}
            {step === 2 && checked && (
                <div className="flex flex-col gap-3">
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('mcp_library.wizard.tools_intro', 'Switch on only what your agents need. You can change this at any time.')}
                    </p>
                    <ViewCheck tools={checked} resources={probeMutation.data?.hasAppResources} richVisuals={richVisuals} />
                    {!!probeMutation.data?.warnings?.length && <p className={cx(ALERT_WARNING, 'm-0')}>
                        {t('mcp_setup.check.partial', 'Some actions could not be included. Only the actions listed here can be enabled.')}
                    </p>}
                    <ToolPicker catalogId={entry?.id} tools={checked} selected={selected} onChange={setSelected} />
                </div>
            )}
            {step === 3 && (
                <div className="flex flex-col gap-5">
                    <section className="flex flex-col gap-2">
                        <h3 className={STEP_HEADING}>{t('mcp_library.access.label', 'Who can use it')}</h3>
                        <AccessPicker value={access} onChange={setAccess} groups={groups} disabled={busy} />
                    </section>
                    <section className="flex flex-col gap-2">
                        <h3 className={STEP_HEADING}>{t('mcp_library.wizard.review', 'Review')}</h3>
                        {risky.length > 0 && (
                            <p className={cx(ALERT_WARNING, 'm-0 break-words')}>
                                {t('mcp_setup.check.risk', 'These actions may make changes or have unknown permissions. Check them before installing.')} {risky.map(tool => actionTitle(t, entry?.id, tool) || tool.name).join(', ')}
                            </p>
                        )}
                        {needsKey && draft.credentialMode === 'shared' && (
                            <p className={cx(ALERT_WARNING, 'm-0')}>{t('mcp_setup.check.shared', 'The people selected here can act on behalf of this account. Check the key’s permissions and spending limits.')}</p>
                        )}
                        <ReviewSummary
                            name={name}
                            host={host}
                            official={!!entry && !entry.selfHosted}
                            needsKey={needsKey}
                            signIn={entry?.signIn}
                            credentialMode={draft.credentialMode}
                            selectedTools={selected.length}
                            accessLine={access.mode === 'groups'
                                ? groups.filter(g => access.groupIds.includes(g.id)).map(g => g.name).join(', ')
                                : accessSummary(t, { mode: 'everyone', groupIds: [] })}
                        />
                    </section>
                    {installMutation.isError && (
                        <div role="alert" className={ALERT_ERROR}>{errorText(t, installMutation.error)}</div>
                    )}
                </div>
            )}
            {step === 4 && installed && (
                <div className="flex flex-col items-center text-center gap-2 py-6">
                    <CheckCircle2 size={36} strokeWidth={1.75} className="text-[var(--ui-success)]" aria-hidden="true" />
                    <p className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                        {t('mcp_library.wizard.done_title', '{name} is ready', { name: installed.name })}
                    </p>
                    <p className={cx('m-0 max-w-md text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {installed.signIn ? t('mcp_setup.signin.personal', 'Each person signs in with their own account in Settings → Connections.') : installed.credentialMode === 'personal'
                            ? nOf(t, 'mcp_setup.done.personal', installed.enabledToolCount,
                                '{count} action is available to the people you chose, as soon as they add their own key under Settings → Connections.',
                                '{count} actions are available to the people you chose, as soon as they add their own key under Settings → Connections.')
                            : nOf(t, 'mcp_setup.done.shared', installed.enabledToolCount,
                                '{count} action is now available in the chats and agents of the people you chose.',
                                '{count} actions are now available in the chats and agents of the people you chose.')}
                    </p>
                    <ExampleMessage richVisuals={richVisuals} catalogId={installed.catalogId}
                        actions={installed.tools.filter(tl => tl.hasApp && tl.enabled).map(tl => tl.name)} />
                </div>
            )}
            <div className="mt-4">
                <SetupGuide key={topic} topic={topic} catalogId={entry?.id} docsUrl={entry?.docsUrl}
                    tools={checked || undefined} selected={selected.length} problem={failure?.code} />
            </div>
        </Modal>
    );
}

function ViewCheck({ tools, resources, richVisuals }: { tools: McpTool[]; resources?: boolean; richVisuals?: boolean }) {
    const { t } = useTranslation();
    const linked = tools.some(tool => tool.hasApp);
    return (
        <div className={cx('flex flex-wrap items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <AppBadge detected={linked ? 'tool' : resources ? 'resource' : undefined} />
            {linked
                ? (richVisuals === false ? t('mcp_setup.apps.off', 'Your organisation has turned off interactive views in chat.') : t('mcp_setup.apps.pick', 'Actions marked MCP Apps can show an interactive view in chat.'))
                : t('mcp_setup.apps.unlinked', 'No interactive view was linked to an action during this check.')}
        </div>
    );
}
