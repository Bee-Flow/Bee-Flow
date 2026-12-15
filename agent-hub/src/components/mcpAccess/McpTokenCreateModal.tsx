import { Check, Copy } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useCreateMcpToken, useEditMcpToken, useMcpTokensQuery } from '../../api/queries/mcpAccess';
import type { McpEligibility, McpLevel, McpServerEligibility, McpScopes, McpServerId, McpTokenCreated, McpTokenRecord } from '../../api/queries/mcpAccess';
import { useTranslation } from '../../hooks/useTranslation';
import useConfirm from '../shared/useConfirm';
import Modal from '../shared/Modal';
import toast from '../shared/Toast';
import { HINT, LABEL } from '../shared/adminUi';
import { MCP_SERVERS, expiryToIso, invalidEntries, parseList, parseToolList, withClientNames } from './mcpAccessLib';
import McpConnectBlock from './McpConnectBlock';
import { mcpOrigin } from './mcpConnect';
import type { ExpiryChoice, McpServerInfo } from './mcpAccessLib';
import { useServerName } from './serverNames';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Checkbox, FIELD, Select, Switch, TextField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface ServerDraft { on: boolean; level: McpLevel; tools: string }

const EMPTY_SERVERS: Record<McpServerId, ServerDraft> = {
    integrations: { on: false, level: 'read', tools: '' },
    automations: { on: false, level: 'read', tools: '' },
    studio: { on: false, level: 'read', tools: '' },
    cms: { on: false, level: 'read', tools: '' },
};

async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

function Reveal({ created, baseUrl, onDone }: { created: McpTokenCreated; baseUrl?: string; onDone: () => void }) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const origin = mcpOrigin(baseUrl);
    // Named after the token, so the commands below add servers the person recognises (and two tokens do not collide).
    const enabled = withClientNames(MCP_SERVERS.filter(s => created.record.scopes[s.id]), created.record.name);

    const copyToken = async () => {
        if (await copyText(created.token)) {
            setCopied(true);
            toast.success(t('mcp_access.reveal.copied', 'Copied'));
        } else {
            toast.error(t('mcp_access.reveal.copy_failed', 'Copying failed. Select the text and copy it by hand.'));
        }
    };

    return (
        <Modal
            open
            onClose={onDone}
            size="lg"
            title={t('mcp_access.reveal.title', 'Your new token')}
            footer={<Button variant="primary" onClick={onDone}>{t('mcp_access.reveal.done', 'Done')}</Button>}
        >
            <div className="flex flex-col gap-4">
                <Banner tone="warning" message={t('mcp_access.reveal.once', 'Copy this token now. It is shown only once and cannot be looked up later.')} />
                <div>
                    <label className={LABEL} htmlFor="mcp-new-token">{t('mcp_access.reveal.token_label', 'Token')}</label>
                    <div className="flex gap-2">
                        <TextField id="mcp-new-token" readOnly className="w-full font-mono" value={created.token} onFocus={e => e.currentTarget.select()} />
                        <Button variant="secondary" icon={copied ? Check : Copy} onClick={copyToken}>
                            {t('mcp_access.reveal.copy', 'Copy')}
                        </Button>
                    </div>
                </div>
                {enabled.length > 0 && <McpConnectBlock servers={enabled} origin={origin} token={created.token} />}
            </div>
        </Modal>
    );
}

function initialServers(scopes: McpScopes = {}) {
    const servers = { ...EMPTY_SERVERS };
    for (const { id } of MCP_SERVERS) {
        const scope = scopes[id];
        if (scope) servers[id] = { on: true, level: scope.level, tools: (scope.tools ?? []).join(', ') };
    }
    return servers;
}

interface ServerCardProps {
    server: McpServerInfo;
    draft: ServerDraft;
    onPatch: (p: Partial<ServerDraft>) => void;
    publish: boolean;
    onPublish: (on: boolean) => void;
    run: boolean;
    onRun: (on: boolean) => void;
    /** What the caller may put on a token. Absent = everything (an older server). */
    eligibility?: McpServerEligibility;
}

function RunPermission({ draft, onPatch, run, onRun, eligibility }: Pick<ServerCardProps, 'draft' | 'onPatch' | 'run' | 'onRun' | 'eligibility'>) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    async function change(checked: boolean) {
        if (checked && draft.level === 'read') {
            const agreed = await confirm({
                title: t('mcp_permissions.confirm_title'),
                description: t('mcp_permissions.confirm_body'),
                confirmLabel: t('mcp_permissions.allow'),
                cancelLabel: t('mcp_access.create.cancel'),
            });
            if (!agreed) return;
            onPatch({ level: 'write' });
        }
        onRun(checked);
    }
    return (
        <div className="flex flex-col gap-1.5">
            <label className={cx('inline-flex cursor-pointer items-center gap-2 text-[var(--ui-text)]', TEXT_MD)}>
                <Checkbox checked={run && draft.level === 'write'} disabled={eligibility?.canWrite === false}
                    onChange={e => void change(e.target.checked)} />
                {t('mcp_access.create.run', 'May start automation runs')}
            </label>
            <p className={`${HINT} mt-0`}>{t('mcp_access.create.run_warn', 'A run really sends mail and writes to real systems. Only automations you have already activated can be started, and the client can never activate one. Leave this off unless the client must start runs. Needs read and write access.')}</p>
            {confirmDialog}
        </div>
    );
}

/** One server: its switch, and (when on) access level, optional tool list and, for the CMS, the publish scope. */
function ServerCard({ server, draft, onPatch, publish, onPublish, run, onRun, eligibility }: ServerCardProps) {
    const { t } = useTranslation();
    const serverName = useServerName();
    const groupId = useId();
    const label = serverName(server.id);
    const unavailable = eligibility?.available === false;
    const canWrite = eligibility?.canWrite !== false;
    const mayPublish = eligibility?.canPublish !== false;
    const canPublish = draft.level === 'write' && mayPublish;
    const levels: Array<{ level: McpLevel; label: string }> = [
        { level: 'read', label: t('mcp_access.create.level_read', 'Read only') },
        { level: 'write', label: t('mcp_access.create.level_write', 'Read and write') },
    ];
    return (
        <div role="group" aria-label={label} className="flex flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-3">
            <div className="flex items-center gap-3">
                <Switch checked={draft.on && !unavailable} disabled={unavailable} onChange={on => onPatch({ on })} label={label} />
                <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</span>
                <code className={cx('ml-auto text-[var(--ui-text-muted)]', TEXT_XS)}>{server.path}</code>
            </div>
            {unavailable && (
                <p className={`${HINT} mt-0`}>{t('mcp_access.create.no_access', "You don't have access to this yourself, so a token can't either.")}</p>
            )}
            {draft.on && !unavailable && (
                <div className="flex flex-col gap-2 pl-1">
                    <div className={cx('flex flex-wrap gap-4 text-[var(--ui-text)]', TEXT_MD)}>
                        {levels.map(o => (
                            <label key={o.level} className="inline-flex cursor-pointer items-center gap-2">
                                <input type="radio" className="accent-[var(--ui-primary)]" name={`${groupId}-level`} checked={draft.level === o.level} disabled={o.level === 'write' && !canWrite} onChange={() => onPatch({ level: o.level })} />
                                {o.label}
                            </label>
                        ))}
                    </div>
                    <textarea className={cx(FIELD, 'h-auto w-full py-2 font-mono')} rows={2} spellCheck={false}
                        aria-label={t('mcp_access.create.tools', 'Only these tools for {server} (optional)', { server: label })}
                        placeholder={t('mcp_access.create.tools_placeholder', 'tool_one, tool_two')}
                        value={draft.tools} onChange={e => onPatch({ tools: e.target.value })} />
                    <p className={`${HINT} mt-0`}>{t('mcp_access.create.tools_hint', 'Separate names with commas or new lines. Empty means every tool the access level allows.')}</p>
                    {server.id === 'automations' && <RunPermission draft={draft} onPatch={onPatch}
                        run={run} onRun={onRun} eligibility={eligibility} />}
                    {server.id === 'cms' && (
                        <div className="flex flex-col gap-1.5">
                            <label className={cx('inline-flex cursor-pointer items-center gap-2 text-[var(--ui-text)]', TEXT_MD)}>
                                <Checkbox checked={publish && canPublish} disabled={!canPublish} onChange={e => onPublish(e.target.checked)} />
                                {t('mcp_access.create.publish', 'May publish the website')}
                            </label>
                            <p className={`${HINT} mt-0`}>{t('mcp_access.create.publish_warn', 'Publishing puts changes on the live website. Leave this off unless the client must go live without you. Needs read and write access.')}</p>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

interface ExpiryProps {
    id: string;
    choice: ExpiryChoice;
    date: string;
    bad: boolean;
    onChoice: (c: ExpiryChoice) => void;
    onDate: (d: string) => void;
}

function ExpiryField({ id, choice, date, bad, onChoice, onDate }: ExpiryProps) {
    const { t } = useTranslation();
    const options: Array<{ value: ExpiryChoice; label: string }> = [
        { value: 'none', label: t('mcp_access.create.expiry_none', 'Never') },
        { value: '30', label: t('mcp_access.create.expiry_30', 'In 30 days') },
        { value: '90', label: t('mcp_access.create.expiry_90', 'In 90 days') },
        { value: '365', label: t('mcp_access.create.expiry_365', 'In a year') },
        { value: 'date', label: t('mcp_access.create.expiry_date', 'On a date') },
    ];
    return (
        <div>
            <label className={LABEL} htmlFor={id}>{t('mcp_access.create.expiry', 'Expires')}</label>
            <div className="flex flex-wrap gap-2">
                <Select id={id} wrapperClassName="w-auto" value={choice} onChange={e => onChoice(e.target.value as ExpiryChoice)}>
                    {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
                {choice === 'date' && (
                    <TextField type="date" className="w-auto" value={date} onChange={e => onDate(e.target.value)}
                        aria-label={t('mcp_access.create.expiry_date_label', 'Expiry date')} />
                )}
            </div>
            {bad && <p className={cx('m-0 mt-1 text-[var(--ui-danger)]', TEXT_SM)}>{t('mcp_access.create.expiry_past', 'Pick a date in the future.')}</p>}
        </div>
    );
}

/** A server the operator has not switched on is not offered at all. */
const offeredServers = (eligibility?: McpEligibility) => MCP_SERVERS.filter(s => eligibility?.[s.id]?.reason !== 'not_enabled');
const isAvailable = (eligibility: McpEligibility | undefined, id: McpServerId) => eligibility?.[id]?.available !== false;

function expiryState(choice: ExpiryChoice, date: string) {
    const expiryIso = expiryToIso(choice, date);
    return { expiryIso, expiryBad: choice === 'date' && (!expiryIso || new Date(expiryIso).getTime() <= Date.now()) };
}

function scopesFrom(servers: Record<McpServerId, ServerDraft>, publish: boolean, run: boolean, eligibility?: McpEligibility): McpScopes {
    const scopes: McpScopes = {};
    for (const s of MCP_SERVERS) {
        const d = servers[s.id];
        if (!d.on || !isAvailable(eligibility, s.id)) continue;
        const tools = parseToolList(d.tools);
        scopes[s.id] = {
            level: d.level,
            ...(tools.length ? { tools } : {}),
            ...(s.id === 'cms' ? { publish: d.level === 'write' && publish && eligibility?.cms?.canPublish !== false } : {}),
            ...(s.id === 'automations' && d.level === 'write' && run ? { run: true } : {}),
        };
    }
    return scopes;
}

function validateAccess(scopes: McpScopes, badIps: string[]) {
    const anyOn = Object.keys(scopes).length > 0;
    const automation = scopes.automations;
    const missingRun = automation?.run && automation.tools && !automation.tools.includes('automations_run');
    return { anyOn, missingRun, invalidAccess: !anyOn || badIps.length > 0 || missingRun };
}

function useTokenDraft(token?: McpTokenRecord) {
    const [name, setName] = useState(token?.name ?? '');
    const initial = token?.scopes ?? {};
    const [servers, setServers] = useState(() => initialServers(initial));
    const [publish, setPublish] = useState(initial.cms?.publish === true);
    const [run, setRun] = useState(initial.automations?.run === true);
    const [ipText, setIpText] = useState(() => token?.ipAllowlist.join('\n') ?? '');
    const [expiry, setExpiry] = useState<ExpiryChoice>('none');
    const [expiryDate, setExpiryDate] = useState('');
    const [tried, setTried] = useState(false);
    function changeServer(id: McpServerId, patch: Partial<ServerDraft>) {
        if (patch.level === 'read' || patch.on === false) {
            if (id === 'automations') setRun(false);
            if (id === 'cms') setPublish(false);
        }
        setServers(all => ({ ...all, [id]: { ...all[id], ...patch } }));
    }
    const ips = useMemo(() => parseList(ipText), [ipText]);
    const badIps = useMemo(() => invalidEntries(ips), [ips]);
    const { data: tokensData } = useMcpTokensQuery();
    const eligibility = tokensData?.eligibility;
    const offered = offeredServers(eligibility);
    const { expiryIso, expiryBad } = expiryState(expiry, expiryDate);
    const nameMissing = !name.trim();
    const scopes = scopesFrom(servers, publish, run, eligibility);
    const { anyOn, missingRun, invalidAccess } = validateAccess(scopes, badIps);
    const invalid = nameMissing || expiryBad || invalidAccess;
    return {
        name, setName, servers, changeServer, publish, setPublish, run, setRun, ipText, setIpText,
        expiry, setExpiry, expiryDate, setExpiryDate, tried, setTried, ips, badIps, eligibility, offered,
        anyOn, expiryIso, expiryBad, nameMissing, invalid, scopes, missingRun, baseUrl: tokensData?.mcpBaseUrl,
    };
}

type Draft = ReturnType<typeof useTokenDraft>;

function useTokenSubmit(draft: Draft, onClose: () => void, token?: McpTokenRecord) {
    const { t } = useTranslation();
    const create = useCreateMcpToken();
    const edit = useEditMcpToken();
    const [created, setCreated] = useState<McpTokenCreated | null>(null);
    const mutation = token ? edit : create;
    const submit = (e: FormEvent) => {
        e.preventDefault();
        draft.setTried(true);
        if (draft.invalid || mutation.isPending) return;
        const { name, scopes, ips, expiryIso } = draft;
        if (token) {
            const previous = { scopes: token.scopes, ipAllowlist: token.ipAllowlist };
            edit.mutate({ id: token.id, body: { scopes, ipAllowlist: ips, previous } }, {
                onSuccess: () => { toast.success(t('mcp_permissions.saved')); onClose(); },
            });
            return;
        }
        create.mutate(
            { name: name.trim(), scopes, ipAllowlist: ips, expiresAt: expiryIso },
            { onSuccess: setCreated },
        );
    };

    return { submit, created, busy: mutation.isPending, error: mutation.error };
}

function ServerFields({ draft, token }: { draft: Draft; token?: McpTokenRecord }) {
    const { t } = useTranslation();
    const serverName = useServerName();
    const { offered, servers, publish, setPublish, run, setRun, eligibility, tried, anyOn } = draft;
    const removed = MCP_SERVERS.filter(s => token?.scopes[s.id] && !isAvailable(eligibility, s.id));
    return (
        <fieldset className="m-0 p-0 border-0 flex flex-col gap-2">
            <legend className={LABEL}>{t('mcp_access.create.servers', 'Servers')}</legend>
            <p className={cx(HINT, 'mt-0 mb-1')}>{t('mcp_access.create.servers_hint', 'A server you leave off cannot be reached with this token.')}</p>
            {removed.length > 0 && <Banner tone="warning" message={t('mcp_permissions.removed', {
                servers: removed.map(s => serverName(s.id)).join(', '),
            })} />}
            {offered.map(s => (
                <ServerCard key={s.id} server={s} draft={servers[s.id]} publish={publish} onPublish={setPublish} run={run} onRun={setRun} eligibility={eligibility?.[s.id]}
                    onPatch={p => draft.changeServer(s.id, p)} />
            ))}
            {draft.missingRun && <Banner tone="warning" message={t('mcp_permissions.missing_tool')} />}
            {tried && !anyOn && <p className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{t('mcp_access.create.no_server', 'Switch on at least one server.')}</p>}
        </fieldset>
    );
}

export default function McpTokenCreateModal({ onClose, token }: { onClose: () => void; token?: McpTokenRecord }) {
    const { t } = useTranslation();
    const formId = useId();
    const draft = useTokenDraft(token);
    const { submit, created, busy, error } = useTokenSubmit(draft, onClose, token);
    const { name, setName, tried, nameMissing, ipText, setIpText, badIps, expiry, expiryDate, expiryBad, setExpiry, setExpiryDate } = draft;
    if (created) return <Reveal created={created} baseUrl={draft.baseUrl} onDone={onClose} />;

    return (
        <Modal
            open
            onClose={onClose}
            size="lg"
            title={token ? t('mcp_permissions.edit_named', { name }) : t('mcp_access.create.title', 'Create an MCP token')}
            footer={(
                <>
                    <Button variant="secondary" onClick={onClose}>{t('mcp_access.create.cancel', 'Cancel')}</Button>
                    <Button variant="primary" type="submit" form={formId} busy={busy}>
                        {token ? t('mcp_permissions.save') : t('mcp_access.create.submit', 'Create token')}
                    </Button>
                </>
            )}
        >
            <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
                {token ? <Banner message={t('mcp_permissions.explain')} /> : <div>
                    <label className={LABEL} htmlFor={`${formId}-name`}>{t('mcp_access.create.name', 'Name')}</label>
                    <TextField id={`${formId}-name`} className="w-full" value={name} maxLength={80} autoComplete="off"
                        placeholder={t('mcp_access.create.name_placeholder', 'Work laptop')}
                        onChange={e => setName(e.target.value)} />
                    {tried && nameMissing && <p className={cx('m-0 mt-1 text-[var(--ui-danger)]', TEXT_SM)}>{t('mcp_access.create.name_required', 'Give the token a name.')}</p>}
                </div>}

                <ServerFields draft={draft} token={token} />

                <div>
                    <label className={LABEL} htmlFor={`${formId}-ips`}>{t('mcp_access.create.ips', 'Allowed IP addresses (optional)')}</label>
                    <textarea id={`${formId}-ips`} className={cx(FIELD, 'h-auto w-full py-2 font-mono')} rows={3} spellCheck={false} value={ipText}
                        placeholder={t('mcp_access.create.ips_placeholder', '203.0.113.0/24')}
                        onChange={e => setIpText(e.target.value)} />
                    <p className={HINT}>{t('mcp_access.create.ips_hint', 'One address or range (CIDR) per line. Empty means any address your organisation allows.')}</p>
                    {badIps.length > 0 && <p className={cx('m-0 mt-1 text-[var(--ui-danger)]', TEXT_SM)}>{t('mcp_access.ips_invalid', 'Not a valid address or range: {list}', { list: badIps.join(', ') })}</p>}
                </div>

                {!token && <ExpiryField id={`${formId}-expiry`} choice={expiry} date={expiryDate} bad={expiryBad} onChoice={setExpiry} onDate={setExpiryDate} />}

                {error && <Banner tone="danger" message={error.code === 'reauth_required' ? t('mcp_permissions.reauth') : error.message} />}
            </form>
        </Modal>
    );
}
