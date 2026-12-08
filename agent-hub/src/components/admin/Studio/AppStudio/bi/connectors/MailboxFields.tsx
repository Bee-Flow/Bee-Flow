import { CheckCircle2, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { postConnector } from '@/api/connectorHttp';
import { TextField } from './ConnectorFields';
import MailboxFileImportFields from './MailboxFileImportFields';
import MailboxHookFields from './MailboxHookFields';
import MailboxRetention from './MailboxRetention';
import type { ModelTable } from '../../tables/tablesManagerModel';
import type { HookAction } from './mailboxHook';
import { providerOptions } from './mailboxFileImport';
import type { MailAccounts } from './mailboxFileImport';
import { INPUT, LABEL, mailboxProviderFields } from './connectorModel';
import type { Connector } from './connectorModel';
import Disclosure from '@/components/shared/Disclosure';
import useTranslation from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import MailboxFailureNote from './MailboxFailureNote';
import { looksRaw, mailboxFailureText, technicalCode } from './mailboxErrors';
import type { MailboxFailure } from './mailboxErrors';
import type { ModelTable as ImportTable } from '../../tables/tablesManagerModel';
import type { OpenSplit } from '../../tables/derive/deriveModel';

/** Sets (or, for '' / null, removes) one optional connector field. */
export type SetOpt = (key: string, value: unknown) => void;

interface VerifyResult extends MailboxFailure {
    ok?: boolean;
    mailbox?: string;
}

/** The last "Check access" answer; held by MailboxFields so it outlives the button. */
function useVerify(connector: Connector, appId: string | null) {
    const { t } = useTranslation();
    const [verify, setVerify] = useState<VerifyResult | null>(null);
    const [verifying, setVerifying] = useState(false);

    const runVerify = async () => {
        setVerifying(true);
        setVerify(null);
        try {
            const res = await postConnector(appId as string, connector.id, 'verify', '{}');
            const body = await res.json().catch(() => null);
            setVerify(body || { ok: false, error: t('studio_apps_bi.connectors.check_failed', 'Check failed ({status})', { status: res.status }) });
        } catch (e) {
            setVerify({ ok: false, error: errorMessage(e) });
        } finally {
            setVerifying(false);
        }
    };
    return { verify, verifying, runVerify };
}

/** What a failed "Check access" says: the code's sentence, else the server's own words when they are a sentence. */
function verifyFailureText(verify: VerifyResult, t: ReturnType<typeof useTranslation>['t']): string {
    const known = mailboxFailureText(verify, t);
    if (known) return known;
    const own = verify.hint || verify.error;
    return own && !looksRaw(own) ? own : t('studio_apps_bi.connectors.mailbox_unreachable', 'Could not reach that mailbox.');
}

/** "Check access": confirms the mailbox and its folder are reachable before you rely on them. */
function VerifyAccess({ connector, disabled, state }: { connector: Connector; disabled?: boolean; state: ReturnType<typeof useVerify> }) {
    const { t } = useTranslation();
    const { verify, verifying, runVerify } = state;
    if (verify && !verify.ok) {
        return (
            <div className="flex flex-col gap-1.5">
                <VerifyButton connector={connector} disabled={disabled} verifying={verifying} onClick={runVerify} />
                <MailboxFailureNote message={verifyFailureText(verify, t)} technical={technicalCode(verify)} />
            </div>
        );
    }
    return (
        <div className="flex items-center gap-3">
            <VerifyButton connector={connector} disabled={disabled} verifying={verifying} onClick={runVerify} />
            {verify ? (
                <span className="text-xs text-[var(--text-secondary)]">
                    {t('studio_apps_bi.connectors.reachable', 'Reachable — {mailbox}.', { mailbox: verify.mailbox || t('studio_apps_bi.connectors.your_mailbox', 'your mailbox') })}
                </span>
            ) : (
                <span className="text-xs text-[var(--text-tertiary)]">{t('studio_apps_bi.connectors.check_access_hint', 'Confirms the mailbox is reachable before you rely on it.')}</span>
            )}
        </div>
    );
}

function VerifyButton({ connector, disabled, verifying, onClick }: { connector: Connector; disabled?: boolean; verifying: boolean; onClick: () => void }) {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled || verifying || !connector.provider}
            className="inline-flex w-fit items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] disabled:opacity-50"
        >
            {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
            {t('studio_apps_bi.connectors.check_access', 'Check access')}
        </button>
    );
}

export interface MailboxFieldsProps {
    connector: Connector;
    setOpt: SetOpt;
    /** Several keys in one edit; `undefined` removes a key. */
    patch: (p: Record<string, unknown>) => void;
    disabled?: boolean;
    appId: string | null;
    saved?: boolean;
    /** Saves the draft; a button that reads the saved connector saves first (saveGate.ts). */
    onSave?: (() => unknown) | null;
    /** Adds a table made from an attached file and points the file import at it. */
    onCreateImportTable?: ((table: ImportTable, columns: Record<string, string>) => void) | null;
    /** Opens "Split a column" on the file import's target table. */
    onSplitColumn?: OpenSplit | null;
    /** The app's actions, for the "when new mail arrives" picker. */
    actions?: Record<string, HookAction> | null;
    /** The app's tables, for the retention date column and the file import. */
    tables?: ModelTable[];
    /** The mail accounts the person may be shown (useAvailableProviders); null lists none but the stored one. */
    mailAccounts?: MailAccounts | null;
}

const PROVIDER_LABEL: Readonly<Record<string, string>> = Object.freeze({ gmail: 'Gmail', outlook: 'Outlook' });

/** "Uses the … account": the account the connector reads, or no name at all before one is chosen. */
function accountSentence(provider: string | undefined, t: ReturnType<typeof useTranslation>['t']): string {
    if (provider === 'gmail' || provider === 'outlook') {
        return t('studio_apps_bi.connectors.mailbox_uses_account', 'Uses the {provider} account you signed in to Bee Flow with — there is no separate sign-in here.', { provider: provider === 'gmail' ? 'Google' : 'Microsoft' });
    }
    return t('studio_mail_import.uses_signed_in_account', 'Uses the account you signed in to Bee Flow with — there is no separate sign-in here.');
}

/** The mail provider: only the accounts the person has, and the one the connector already reads. */
function ProviderSelect({ connector, patch, disabled, mailAccounts }: { connector: Connector; patch: MailboxFieldsProps['patch']; disabled?: boolean; mailAccounts: MailAccounts | null }) {
    const { t } = useTranslation();
    return (
        <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('studio_apps_bi.connectors.mail_provider', 'Mail provider')}</span>
            <select
                className={INPUT}
                value={connector.provider || ''}
                onChange={(e) => { const provider = e.target.value || undefined; patch({ provider, ...mailboxProviderFields(provider) }); }}
                disabled={disabled}
                aria-label={t('studio_apps_bi.connectors.mail_provider', 'Mail provider')}
            >
                <option value="">{t('studio_apps_bi.connectors.choose', 'Choose…')}</option>
                {providerOptions(mailAccounts, connector.provider).map((p) => <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>)}
            </select>
        </label>
    );
}

/**
 * Mailbox settings.
 *
 * The point this panel has to make, because it is the thing people ask about:
 * there is NO separate sign-in here. It reads mail with the account you already
 * used to sign in to Bee Flow, and it names only the accounts the person has.
 *
 * "Shared" means different things per provider and we say so out loud rather
 * than letting someone discover it at send time: Outlook can open a real shared
 * mailbox you have been given access to; the Gmail API cannot open anyone
 * else's mailbox at all, so there it means mail delivered to a team address
 * inside your own.
 */
export default function MailboxFields({ connector, setOpt, patch, disabled, appId, saved, onSave, onCreateImportTable, onSplitColumn = null, actions, tables = [], mailAccounts = null }: MailboxFieldsProps) {
    const { t } = useTranslation();
    const shared = connector.mode === 'shared';
    const isGmail = connector.provider === 'gmail';
    const verifyState = useVerify(connector, appId);

    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-2">
                <ProviderSelect connector={connector} patch={patch} disabled={disabled} mailAccounts={mailAccounts} />
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t('studio_apps_bi.connectors.which_mailbox', 'Which mailbox')}</span>
                    <select
                        className={INPUT}
                        value={connector.mode || 'personal'}
                        onChange={(e) => setOpt('mode', e.target.value)}
                        disabled={disabled}
                        aria-label={t('studio_apps_bi.connectors.which_mailbox', 'Which mailbox')}
                    >
                        <option value="personal">{t('studio_apps_bi.connectors.mailbox_mine', 'Mine (the account I signed in with)')}</option>
                        <option value="shared">{t('studio_apps_bi.connectors.mailbox_shared', 'A shared mailbox')}</option>
                    </select>
                </label>
            </div>

            <p className="-mt-1 text-xs text-[var(--text-tertiary)]">
                {accountSentence(connector.provider, t)}
            </p>

            {shared ? (
                <>
                    <TextField
                        label={t('studio_apps_bi.connectors.shared_address', 'Shared mailbox address')}
                        value={connector.address}
                        onChange={(v) => setOpt('address', v)}
                        disabled={disabled}
                        placeholder="support@yourcompany.com"
                    />
                    <p className="-mt-1 text-xs text-[var(--text-tertiary)]">
                        {isGmail
                            ? t('studio_apps_bi.connectors.shared_gmail_note', 'Gmail cannot open someone else’s mailbox, so this must be a team address delivered to your own inbox and verified as a “send mail as” alias.')
                            : t('studio_apps_bi.connectors.shared_outlook_note', 'Your Microsoft admin must have given you access to this mailbox, and the connection needs the shared-mailbox permission (reconnect Microsoft in Settings → Connections if it does not).')}
                    </p>
                </>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
                <TextField
                    label={t('studio_apps_bi.connectors.folder_or_label', 'Folder or label')}
                    value={connector.folder}
                    onChange={(v) => setOpt('folder', v)}
                    disabled={disabled}
                    placeholder={t('studio_mail_import.folder_placeholder', 'Inbox, or Inbox/Orders')}
                />
                <TextField
                    label={t('studio_apps_bi.connectors.mail_matching', 'Only mail matching (optional)')}
                    value={connector.query}
                    onChange={(v) => setOpt('query', v)}
                    disabled={disabled}
                    placeholder="label:support"
                />
            </div>
            <p className="-mt-1 text-xs text-[var(--text-tertiary)]">
                {t('studio_mail_import.folder_hint', 'The folder or label by the name you see in your mail, any case. A folder inside another: Inbox/Orders.')}
            </p>
            <Disclosure title={t('studio_mail_import.search_help', 'How to search')}>
                <p className="text-xs text-[var(--text-tertiary)]">
                    {t('studio_apps_bi.connectors.mail_matching_hint', 'A search keeps the table to the mail you actually want. label:a label:b takes mail with both labels, label:a OR label:b mail with either, label:"name with spaces" a label with a space (in Outlook a label is a category). Leave it empty to take everything in the folder.')}
                </p>
            </Disclosure>

            {saved ? <VerifyAccess connector={connector} disabled={disabled} state={verifyState} /> : null}

            <MailboxFileImportFields connector={connector} tables={tables} patch={patch} disabled={disabled} appId={appId} saved={saved} onSave={onSave} onCreateTable={onCreateImportTable} onSplitColumn={onSplitColumn} />

            {/* Folded where the connector is there for its attached files; open where the mail itself is the point. */}
            <Disclosure title={t('studio_mail_import.mail_options', 'Mail options')} hint={t('studio_mail_import.mail_options_hint', 'An action on new mail, and how long mail is kept')} defaultOpen={!connector.fileImport || !!connector.onNewRecord}>
                <div className="flex flex-col gap-3">
                    <MailboxHookFields connector={connector} actions={actions} patch={patch} disabled={disabled} />
                    <MailboxRetention connector={connector} tables={tables} patch={patch} disabled={disabled} />
                </div>
            </Disclosure>
        </div>
    );
}
