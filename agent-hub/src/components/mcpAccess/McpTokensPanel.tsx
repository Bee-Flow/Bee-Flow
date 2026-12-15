import { KeyRound, Loader2, Plus } from 'lucide-react';
import { useState } from 'react';
import { useMcpTokensQuery, useRevokeMcpToken, useSetMcpTokenEnabled } from '../../api/queries/mcpAccess';
import type { McpEligibility, McpTokenRecord } from '../../api/queries/mcpAccess';
import { useTranslation } from '../../hooks/useTranslation';
import toast from '../shared/Toast';
import useConfirm from '../shared/useConfirm';
import { ALERT_INFO, CHIP, CHIP_ERROR, CHIP_WARNING, HINT } from '../mcpLibrary/ui';
import McpTokenCreateModal from './McpTokenCreateModal';
import { MCP_SERVERS } from './mcpAccessLib';
import { useServerName } from './serverNames';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { Switch } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString();

interface TokenRowProps {
    token: McpTokenRecord;
    onEdit: (token: McpTokenRecord) => void;
    onRevoke: (token: McpTokenRecord) => void;
    onToggle: (token: McpTokenRecord, enabled: boolean) => void;
    busy: boolean;
    eligibility?: McpEligibility;
}

/** What a row needs to know about its token: lifecycle flags, granted servers and those its owner lost. */
function tokenState(token: McpTokenRecord, eligibility?: McpEligibility) {
    const revoked = !!token.revokedAt;
    const expired = !revoked && !!token.expiresAt && new Date(token.expiresAt).getTime() <= Date.now();
    const off = !revoked && (token.enabled === false || !!token.disabledAt);
    const granted = MCP_SERVERS.filter(s => token.scopes[s.id]);
    // A server the owner no longer has access to: the gate refuses it on every call.
    const lost = revoked ? [] : granted.filter(s => eligibility?.[s.id]?.reason === 'no_access');
    return { revoked, expired, off, granted, lost };
}

function TokenRow({ token, onEdit, onRevoke, onToggle, busy, eligibility }: TokenRowProps) {
    const { t } = useTranslation();
    const serverName = useServerName();
    const { revoked, expired, off, granted, lost } = tokenState(token, eligibility);
    const levelWord = (level: string) => (level === 'write' ? t('mcp_access.level.write', 'read and write') : t('mcp_access.level.read', 'read only'));

    return (
        <li className={`flex flex-col gap-2 px-4 py-3 ${revoked || expired || off ? 'opacity-70' : ''}`}>
            <div className="flex flex-wrap items-center gap-2">
                <span className={cx('break-all font-medium text-[var(--ui-text)]', TEXT_MD)}>{token.name}</span>
                {revoked && <span className={CHIP_ERROR}>{t('mcp_access.tokens.revoked', 'Revoked')}</span>}
                {off && <span className={CHIP}>{t('mcp_access.tokens.disabled', 'Switched off')}</span>}
                {expired && <span className={CHIP_WARNING}>{t('mcp_access.tokens.expired', 'Expired')}</span>}
                <div className="flex-1" />
                {!revoked && (
                    <Switch checked={!off} onChange={on => onToggle(token, on)}
                        label={t('mcp_access.tokens.switch_named', 'Token {name} on or off', { name: token.name })} />
                )}
                {!revoked && !expired && (
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => onEdit(token)}
                        aria-label={t('mcp_permissions.edit_named', { name: token.name })}>
                        {t('mcp_permissions.edit')}
                    </Button>
                )}
                {!revoked && (
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => onRevoke(token)}
                        aria-label={t('mcp_access.tokens.revoke_named', 'Revoke {name}', { name: token.name })}>
                        {t('mcp_access.tokens.revoke', 'Revoke')}
                    </Button>
                )}
            </div>
            <div className="flex flex-wrap gap-1.5">
                {granted.map((s) => {
                    const scope = token.scopes[s.id]!;
                    return (
                        <span key={s.id} className={CHIP}>
                            {serverName(s.id)}: {levelWord(scope.level)}
                            {s.id === 'cms' && scope.publish ? `, ${t('mcp_access.tokens.may_publish', 'may publish')}` : ''}
                            {s.id === 'automations' && scope.run ? `, ${t('mcp_access.tokens.may_run', 'may start runs')}` : ''}
                        </span>
                    );
                })}
                {granted.length === 0 && <span className={CHIP}>{t('mcp_access.tokens.no_servers', 'No servers')}</span>}
            </div>
            {lost.map(s => (
                <p key={s.id} className={cx('m-0 text-[var(--warning-ink)]', TEXT_SM)}>
                    {t('mcp_access.tokens.lost_access', 'You no longer have access to {server}, so this token cannot use it.', { server: serverName(s.id) })}
                </p>
            ))}
            {granted.map((s) => {
                const tools = token.scopes[s.id]?.tools;
                if (!tools?.length) return null;
                return (
                    <p key={s.id} className={`${HINT} mt-0 break-words`}>
                        {t('mcp_access.tokens.tools_only', '{server}: only {tools}', { server: serverName(s.id), tools: tools.join(', ') })}
                    </p>
                );
            })}
            <p className={`${HINT} mt-0`}>
                {token.ipAllowlist.length
                    ? t('mcp_access.tokens.ips', 'Allowed from {list}', { list: token.ipAllowlist.join(', ') })
                    : t('mcp_access.tokens.any_ip', 'Any address your organisation allows')}
            </p>
            <p className={`${HINT} mt-0`}>
                {t('mcp_access.tokens.created', 'Created {date}', { date: fmtDate(token.createdAt) })}
                {' · '}
                {token.expiresAt ? t('mcp_access.tokens.expires', 'Expires {date}', { date: fmtDate(token.expiresAt) }) : t('mcp_access.tokens.no_expiry', 'No expiry')}
                {' · '}
                {token.lastUsedAt ? t('mcp_access.tokens.last_used', 'Last used {date}', { date: fmtDate(token.lastUsedAt) }) : t('mcp_access.tokens.never_used', 'Never used')}
            </p>
        </li>
    );
}

function TokenHeader({ eligibility, onCreate }: { eligibility?: McpEligibility; onCreate: () => void }) {
    const { t } = useTranslation();
    const allDisabled = MCP_SERVERS.every(s => eligibility?.[s.id]?.reason === 'not_enabled');
    const policyBlocked = eligibility?.policy.allowed === false;
    return (
        <>
            <div className="flex items-start gap-3">
                <KeyRound className="mt-0.5 size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <h3 id="mcp-tokens-title" className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('mcp_access.tokens.title', 'MCP tokens')}</h3>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('mcp_access.tokens.intro', 'Give each MCP client, such as a desktop assistant, a code editor or a command-line agent, its own token, limited to the servers and tools you choose. Each token can be revoked on its own.')}
                    </p>
                </div>
                <Button variant="primary" icon={Plus} disabled={policyBlocked || allDisabled} onClick={onCreate}>
                    {t('mcp_access.tokens.create', 'Create token')}
                </Button>
            </div>

            {policyBlocked && <Banner tone="warning" message={t('mcp_access.tokens.policy_blocked', 'Your organisation does not allow you to use MCP, so you cannot create tokens.')} />}
            {!policyBlocked && allDisabled && <Banner message={t('server_settings.mcp.disabled')} />}
        </>
    );
}

/**
 * Settings → MCP tokens: the named tokens an external MCP client (Claude Code,
 * Cursor) uses to reach this account, each limited to the servers and tools
 * chosen when it was made. A token's secret is shown once, at creation.
 */
export default function McpTokensPanel() {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const query = useMcpTokensQuery();
    const revoke = useRevokeMcpToken();
    const setEnabled = useSetMcpTokenEnabled();
    const [editor, setEditor] = useState<McpTokenRecord | 'new' | null>(null);

    const onRevoke = async (token: McpTokenRecord) => {
        const ok = await confirm({
            title: t('mcp_access.tokens.revoke_title', 'Revoke "{name}"?', { name: token.name }),
            description: t('mcp_access.tokens.revoke_desc', 'Every client that uses this token loses access straight away. This cannot be undone.'),
            confirmLabel: t('mcp_access.tokens.revoke_confirm', 'Revoke token'),
            cancelLabel: t('mcp_access.create.cancel', 'Cancel'),
            destructive: true,
        });
        if (!ok) return;
        revoke.mutate(token.id, { onSuccess: () => toast.success(t('mcp_access.tokens.revoked_toast', 'Token revoked')) });
    };

    const onToggle = (token: McpTokenRecord, enabled: boolean) => {
        setEnabled.mutate({ id: token.id, enabled }, {
            onError: err => toast.error(err.message),
        });
    };

    const tokens = query.data?.tokens ?? [];
    const eligibility = query.data?.eligibility;

    return (
        <section aria-labelledby="mcp-tokens-title" className="flex flex-col gap-4">
            <TokenHeader eligibility={eligibility} onCreate={() => setEditor('new')} />

            {query.data?.legacy.exists && (
                <div className={ALERT_INFO} role="note">
                    <div>
                        <strong className="font-semibold">{t('mcp_access.tokens.legacy_title', 'Legacy token')}</strong>
                        {' '}
                        {t('mcp_access.tokens.legacy_body', 'You also have a legacy MCP token, for example from the mobile app. It reaches every MCP server and cannot be limited. Your organisation can choose to refuse legacy tokens.')}
                    </div>
                </div>
            )}

            {query.isPending && (
                <div role="status" className={cx('flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    {t('mcp_access.tokens.loading', 'Loading your MCP tokens…')}
                </div>
            )}

            {query.isError && (
                <Banner
                    tone="danger"
                    message={query.error.message}
                    action={<Button variant="secondary" size="sm" onClick={() => query.refetch()}>{t('mcp_access.tokens.retry', 'Try again')}</Button>}
                />
            )}

            {query.isSuccess && tokens.length === 0 && (
                <EmptyState icon={KeyRound} message={t('mcp_access.tokens.empty', 'You have no MCP tokens yet.')} />
            )}

            {tokens.length > 0 && (
                <ul className="m-0 list-none divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-0">
                    {tokens.map(tok => <TokenRow key={tok.id} token={tok} onEdit={setEditor} onRevoke={onRevoke} onToggle={onToggle} busy={revoke.isPending} eligibility={eligibility} />)}
                </ul>
            )}

            {revoke.isError && <Banner tone="danger" message={revoke.error.message} />}

            {editor && <McpTokenCreateModal token={editor === 'new' ? undefined : editor} onClose={() => setEditor(null)} />}
            {confirmDialog}
        </section>
    );
}
