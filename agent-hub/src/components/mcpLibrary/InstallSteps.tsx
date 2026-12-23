import { BadgeCheck, CheckCircle2, ExternalLink, Globe, KeyRound, PlugZap, ShieldCheck, TriangleAlert, User, Users } from 'lucide-react';
import { useId } from 'react';
import ChoiceCards from '../shared/ChoiceCards';
import type { AuthStyle, CatalogEntry, McpTool } from '../../api/queries/mcpLibrary';
import { isZenvoicesUrl } from '@/shared/mcp/catalog.mts';
import { useTranslation } from '../../hooks/useTranslation';
import { catalogText, toolCount } from './libraryText';
import { AppBadge } from './AppSupport';
import { ProviderSignIn, SignedIn } from './ProviderSignIn';
import ServerLogo from './ServerLogo';
import { ALERT_ERROR, ALERT_INFO, ALERT_SUCCESS, ALERT_WARNING, HINT, LABEL } from './ui';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

export interface ConnectDraft {
    flowId?: string;
    name: string;
    url: string;
    authStyle: AuthStyle;
    header: string;
    credential: string;
    credentialMode: 'shared' | 'personal';
}

interface ConnectStepProps {
    entry: CatalogEntry | null;
    draft: ConnectDraft;
    onDraft: (patch: Partial<ConnectDraft>) => void;
    onCheck: () => void;
    checking: boolean;
    checkError: string | null;
    checkedTools: McpTool[] | null;
}

/** The endpoint, the key, and whose key it is — then a live check before going on. */
export function ConnectStep({ entry, draft, onDraft, onCheck, checking, checkError, checkedTools }: ConnectStepProps) {
    const { t } = useTranslation();
    const urlId = useId();
    const nameId = useId();
    const keyId = useId();
    const headerId = useId();
    const custom = !entry;
    const editableUrl = custom || !!entry?.selfHosted || !!entry?.organizationUrl;
    const organizationUrl = entry?.organizationUrl ? draft.url.trim() : undefined;
    const needsKey = !entry?.signIn && (entry ? entry.authStyle !== 'none' : draft.authStyle !== 'none');
    let host: string | null = entry && !entry.selfHosted ? entry.host : null;
    if (!host && draft.url) { try { host = new URL(draft.url).hostname; } catch { host = null; } }

    return (
        <div className="flex flex-col gap-4">
            {entry && (
                <div className="flex items-start gap-3">
                    <ServerLogo server={{ id: entry.id, name: entry.name, repository: entry.repository, homepage: entry.homepage }} size={40} />
                    <div className="min-w-0">
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{catalogText(t, entry.id, 'description', entry.description)}</p>
                        <AppBadge evidence={entry.appSupport} />
                        {entry.docsUrl && (
                            <a href={entry.docsUrl} target="_blank" rel="noopener noreferrer" className={cx('mt-1 inline-flex items-center gap-1 text-[var(--ui-text)] underline underline-offset-2', TEXT_SM, FOCUS_RING)}>
                                {t('mcp_library.wizard.vendor_docs', 'Vendor documentation')}
                                <ExternalLink size={12} aria-hidden="true" />
                            </a>
                        )}
                    </div>
                </div>
            )}

            {custom && (
                <div>
                    <label htmlFor={nameId} className={LABEL}>{t('mcp_library.wizard.name', 'Name')}</label>
                    <TextField id={nameId} className="w-full" value={draft.name} maxLength={120} onChange={e => onDraft({ name: e.target.value })}
                        placeholder={t('mcp_library.wizard.name_placeholder', 'For example: Our support desk')} />
                </div>
            )}

            {editableUrl ? (
                <div>
                    <label htmlFor={urlId} className={LABEL}>{t('mcp_library.wizard.url', 'Server address')}</label>
                    <TextField id={urlId} className="w-full font-mono" value={draft.url} inputMode="url" autoComplete="off" spellCheck={false}
                        onChange={e => onDraft({ url: e.target.value, flowId: undefined })}
                        placeholder={entry?.organizationUrl ? entry.url + '/…' : entry?.selfHosted ? entry.url : t('mcp_library.wizard.url_example', 'https://mcp.example.com/mcp')} />
                    <p className={HINT}>{entry?.organizationUrl
                        ? t('mcp_setup.address.zenvoices', 'Copy the MCP connection URL from Manage → Organisation → MCP in Zenvoices. Your administrator can also give you this address.')
                        : t('mcp_setup.address.help', 'Use the public https address in the provider’s MCP guide. Leave out passwords, keys and extra options.')}</p>
                </div>
            ) : (
                <div className={ALERT_INFO}>
                    <Globe size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                    <span>
                        {t('mcp_setup.connect.destination', 'When you use {name}, Bee Flow sends the information needed for that action to {host}.', { host: host || '', name: entry?.name || '' })}
                        {' '}<span className="inline-flex items-center gap-1 font-medium text-[var(--success-ink)]"><BadgeCheck size={12} aria-hidden="true" />{t('mcp_setup.connect.official', 'Official address')}</span>
                    </span>
                </div>
            )}

            {custom && (
                <div className="flex flex-col gap-2">
                    <span className={LABEL}>{t('mcp_library.wizard.auth', 'How the server checks who is calling')}</span>
                    <SegmentedControl
                        value={draft.authStyle}
                        onChange={v => onDraft({ authStyle: v })}
                        label={t('mcp_library.wizard.auth', 'How the server checks who is calling')}
                        className="self-start"
                        options={[
                            { id: 'none', label: t('mcp_library.wizard.auth_none', 'No key') },
                            { id: 'bearer', label: t('mcp_library.wizard.auth_bearer', 'Bearer token') },
                            { id: 'header', label: t('mcp_library.wizard.auth_header', 'Key in a header') },
                        ]}
                    />
                    {draft.authStyle === 'header' && (
                        <div>
                            <label htmlFor={headerId} className={LABEL}>{t('mcp_library.wizard.header_name', 'Header name')}</label>
                            <TextField id={headerId} className="w-full font-mono" value={draft.header} maxLength={64} onChange={e => onDraft({ header: e.target.value })} placeholder={t('mcp_library.wizard.header_example', 'X-Api-Key')} />
                        </div>
                    )}
                </div>
            )}

            {entry?.signIn && (
                <div className="flex flex-col gap-2">
                    {entry.credential?.help && <p className={HINT}>{catalogText(t, entry.id, 'help', entry.credential.help)}</p>}
                    {draft.flowId
                        ? <SignedIn flowId={draft.flowId} disabled={checking} onChange={() => onDraft({ flowId: undefined })} />
                        : <ProviderSignIn key={organizationUrl} catalogId={entry.id} name={entry.name}
                            organizationUrl={organizationUrl} disabled={organizationUrl !== undefined && !isZenvoicesUrl(organizationUrl)}
                            onApproved={flowId => onDraft({ flowId })} />}
                </div>
            )}

            {needsKey && (
                <>
                    <ChoiceCards
                        value={draft.credentialMode}
                        onChange={v => onDraft({ credentialMode: v })}
                        ariaLabel={t('mcp_library.key.whose', 'Whose key')}
                        columns={2}
                        appearance="radio"
                        options={[
                            {
                                value: 'personal',
                                label: t('mcp_library.key.personal', 'Everyone uses their own key'),
                                description: t('mcp_setup.key.personal', 'Recommended. Your key is saved only for you. Others add their own in Settings → Connections.'),
                                Icon: User,
                            },
                            {
                                value: 'shared',
                                label: t('mcp_library.key.shared', 'One key for everyone'),
                                description: t('mcp_setup.key.shared', 'Everyone with access uses this account and its permissions. Use a separate account with limited rights.'),
                                Icon: Users,
                            },
                        ]}
                    />
                    <div>
                        <label htmlFor={keyId} className={LABEL}>
                            {entry?.credential?.label ? catalogText(t, entry.id, 'label', entry.credential.label) : t('mcp_library.wizard.key', 'API key or token')}
                        </label>
                        <TextField id={keyId} type="password" className="w-full font-mono" value={draft.credential} autoComplete="new-password" spellCheck={false}
                            onChange={e => onDraft({ credential: e.target.value })}
                            placeholder={t('mcp_library.wizard.key_placeholder', 'Paste the key')} />
                        <p className={HINT}>
                            {entry?.credential?.help ? catalogText(t, entry.id, 'help', entry.credential.help) : t('mcp_library.wizard.key_hint', 'Stored encrypted for your organisation and only ever sent to this server.')}
                            {entry?.credential?.helpUrl && (
                                <>
                                    {' '}
                                    <a href={entry.credential.helpUrl} target="_blank" rel="noopener noreferrer" className={cx('inline-flex items-center gap-0.5 text-[var(--ui-text)] underline underline-offset-2', FOCUS_RING)}>
                                        {t('mcp_library.wizard.create_key', 'Create one')}<ExternalLink size={12} aria-hidden="true" />
                                    </a>
                                </>
                            )}
                        </p>
                    </div>
                </>
            )}

            {entry?.safetyNote && (
                <div className={ALERT_WARNING}>
                    <ShieldCheck size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                    <span>{catalogText(t, entry.id, 'safetyNote', entry.safetyNote)}</span>
                </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" icon={PlugZap} busy={checking} onClick={onCheck}
                    disabled={checking || (entry?.signIn && !draft.flowId) || (editableUrl && !draft.url.trim()) || (custom && draft.authStyle === 'header' && !draft.header.trim()) || (needsKey && draft.credentialMode === 'shared' && !draft.credential.trim())}>
                    {checking ? t('mcp_library.wizard.checking', 'Checking…') : t('mcp_library.wizard.check', 'Check connection')}
                </Button>
                {checkedTools && checkedTools.length > 0 && !checking && (
                    <span role="status" className={cx('inline-flex items-center gap-1.5 font-medium text-[var(--success-ink)]', TEXT_SM)}>
                        <CheckCircle2 size={14} aria-hidden="true" />
                        {t('mcp_library.wizard.connected', 'Connected · {tools}', { tools: toolCount(t, checkedTools.length) })}
                    </span>
                )}
            </div>
            {!checkedTools && !checkError && <p className={HINT}>{t('mcp_setup.check.explain', 'Bee Flow asks the provider which actions you can use. The check runs none of them.')}</p>}
            {checkedTools && checkedTools.length === 0 && !checking && (
                <div role="alert" className={ALERT_WARNING}>
                    <TriangleAlert size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                    <span>{t('mcp_setup.connect.none', 'No actions are available. Check which permissions the provider has granted.')}</span>
                </div>
            )}
            {checkError && !checking && (
                <div role="alert" className={ALERT_ERROR}>
                    <TriangleAlert size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                    <span>{checkError}</span>
                </div>
            )}
        </div>
    );
}

interface ReviewProps {
    signIn?: boolean;
    name: string;
    host: string | null;
    official: boolean;
    needsKey: boolean;
    credentialMode: 'shared' | 'personal';
    selectedTools: number;
    accessLine: string;
}

/** The last look before anything is created: what goes where, with whose key. */
export function ReviewSummary({ name, host, official, needsKey, signIn, credentialMode, selectedTools, accessLine }: ReviewProps) {
    const { t } = useTranslation();
    const row = 'flex items-start gap-3 py-2';
    return (
        <div className="flex flex-col gap-3">
            <dl className="m-0 divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-4">
                <div className={row}>
                    <Globe size={14} className="mt-0.5 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <dt className="sr-only">{t('mcp_library.review.server', 'Server')}</dt>
                    <dd className={cx('m-0 text-[var(--ui-text)]', TEXT_MD)}>
                        <strong className="font-semibold">{name}</strong>{' · '}<span className={cx('font-mono', TEXT_SM)}>{host}</span>
                        {official && <span className={cx('ml-1.5 inline-flex items-center gap-1 font-medium text-[var(--success-ink)]', TEXT_XS)}><BadgeCheck size={12} aria-hidden="true" />{t('mcp_library.official', 'Official')}</span>}
                    </dd>
                </div>
                <div className={row}>
                    <KeyRound size={14} className="mt-0.5 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <dt className="sr-only">{signIn ? t('mcp_setup.signin.label', 'Sign-in') : t('mcp_library.review.key', 'Key')}</dt>
                    <dd className={cx('m-0 text-[var(--ui-text)]', TEXT_MD)}>
                        {signIn ? t('mcp_setup.signin.personal', 'Each person signs in with their own account in Settings → Connections.') : !needsKey
                            ? t('mcp_library.review.no_key', 'No key: the server is public.')
                            : credentialMode === 'shared'
                                ? t('mcp_library.review.shared', 'Your key, shared with everyone who has access.')
                                : t('mcp_library.review.personal', 'Every member connects their own key.')}
                    </dd>
                </div>
                <div className={row}>
                    <PlugZap size={14} className="mt-0.5 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <dt className="sr-only">{t('mcp_setup.review.actions', 'Actions')}</dt>
                    <dd className={cx('m-0 text-[var(--ui-text)]', TEXT_MD)}>{t('mcp_library.review.tools_on', '{tools} switched on', { tools: toolCount(t, selectedTools) })}</dd>
                </div>
                <div className={row}>
                    <Users size={14} className="mt-0.5 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <dt className="sr-only">{t('mcp_library.review.access', 'Who can use it')}</dt>
                    <dd className={cx('m-0 text-[var(--ui-text)]', TEXT_MD)}>{accessLine}</dd>
                </div>
            </dl>
            <div className={ALERT_SUCCESS}>
                <ShieldCheck size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                <span>{t('mcp_setup.review.safety', 'Bee Flow uses only the actions you select in chat. After a refresh, new or changed actions need your approval. These actions are unavailable in automations.')}</span>
            </div>
        </div>
    );
}
