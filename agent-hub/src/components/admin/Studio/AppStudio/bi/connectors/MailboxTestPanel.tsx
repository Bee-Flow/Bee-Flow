import { CheckCircle2, Loader2, Paperclip, Plug } from 'lucide-react';
import { useState } from 'react';
import { apiJson } from '@/api/typedRequest';
import { RefusedError, errorBody } from '@/api/mutate';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { runWithSave, saveFirstLabel } from '../saveGate';
import MailboxFailureNote from './MailboxFailureNote';
import { testFailureMessage } from './connectorModel';
import type { Connector } from './connectorModel';
import { technicalCode } from './mailboxErrors';

/** One message as "Test it" shows it (server/appStudio/mailboxSamples.mts mailSample). */
interface SampleMessage {
    subject?: string;
    fromName?: string;
    fromEmail?: string;
    receivedAt?: string | null;
    hasAttachments?: boolean;
    attachments?: Array<{ name: string; type: string; size?: number; importable?: boolean }>;
}

type State =
    | { status: 'running' }
    | { status: 'done'; mailbox: string | null; messages: SampleMessage[] }
    | { status: 'error'; message: string; technical: string | null }
    | null;

/** A received time, short and in the person's locale. */
function when(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** The messages as the rows they would become: subject, from, received, and each attached file. */
function SampleMessages({ messages }: { messages: SampleMessage[] }) {
    const { t } = useTranslation();
    const th = 'px-2 py-1 font-medium text-[var(--text-secondary)]';
    return (
        <div className="overflow-x-auto rounded-md border border-[var(--border-default)]">
            <table className="w-full text-left text-xs">
                <thead>
                    <tr>
                        <th className={th}>{t('studio_mail_import.col_subject', 'Subject')}</th>
                        <th className={th}>{t('studio_mail_import.col_from', 'From')}</th>
                        <th className={th}>{t('studio_mail_import.col_received', 'Received')}</th>
                        <th className={th}>{t('studio_mail_import.col_files', 'Attached files')}</th>
                    </tr>
                </thead>
                <tbody>
                    {messages.map((m, i) => (
                        <tr key={i} className="border-t border-[var(--border-default)] align-top">
                            <td className="px-2 py-1 text-[var(--text-primary)]">{m.subject || t('studio_mail_import.no_subject', '(no subject)')}</td>
                            <td className="px-2 py-1 text-[var(--text-primary)]">{m.fromName || m.fromEmail}</td>
                            <td className="px-2 py-1 whitespace-nowrap text-[var(--text-secondary)]">{when(m.receivedAt)}</td>
                            <td className="px-2 py-1">
                                {m.attachments?.length ? (
                                    <ul className="flex flex-col gap-0.5">
                                        {m.attachments.map((a, j) => (
                                            <li key={j} className="flex items-center gap-1 text-[var(--text-primary)]">
                                                <Paperclip className="h-3 w-3 shrink-0 text-[var(--text-tertiary)]" aria-hidden="true" />
                                                <span>{a.name}</span>
                                                <span className="rounded bg-[var(--bg-tertiary)] px-1 text-[10px] uppercase text-[var(--text-secondary)]">{a.type}</span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : <span className="text-[var(--text-tertiary)]">{t('studio_mail_import.no_files', 'none')}</span>}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Outcome({ state }: { state: State }) {
    const { t } = useTranslation();
    if (!state || state.status === 'running') return null;
    if (state.status === 'error') return <MailboxFailureNote message={state.message} technical={state.technical} />;
    return (
        <div className="flex flex-col gap-1.5">
            <p className="flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                    {state.messages.length
                        ? t('studio_mail_import.test_works', 'It works. The newest {n} messages, as the rows they would become:', { n: state.messages.length })
                        : t('studio_mail_import.test_empty', 'It works, but there is no mail in this folder in the period it looks back over.')}
                </span>
            </p>
            {state.messages.length ? <SampleMessages messages={state.messages} /> : null}
        </div>
    );
}

interface MailboxTestPanelProps {
    connector: Connector;
    appId: string | null;
    disabled?: boolean;
    problem: string | null;
    saved?: boolean;
    onSave?: (() => unknown) | null;
}

/**
 * "Test it" for a mailbox: reads the saved connector's mailbox now and shows the newest messages
 * as rows, each with its attached files. Saves first when the draft has changes (saveGate.ts).
 * Owner only on the server; nothing is written.
 */
export default function MailboxTestPanel({ connector, appId, disabled, problem, saved = true, onSave }: MailboxTestPanelProps) {
    const { t } = useTranslation();
    const [state, setState] = useState<State>(null);
    const fetchSample = async () => {
        setState({ status: 'running' });
        try {
            const body: { mailbox?: string | null; messages?: SampleMessage[] } = await apiJson('POST /api/studio-apps/{id}/data/connectors/{connectorId}/mail-sample', { params: { id: appId as string, connectorId: connector.id }, body: {} });
            setState({ status: 'done', mailbox: body?.mailbox ?? null, messages: Array.isArray(body?.messages) ? body.messages : [] });
        } catch (e) {
            if (e instanceof RefusedError) { const body = errorBody(e); setState({ status: 'error', message: testFailureMessage(e.status, body, t), technical: technicalCode(body) }); return; }
            setState({ status: 'error', message: messageOf(e, t('studio_apps_bi.sync.err_unreachable', 'Could not reach the server.')), technical: null });
        }
    };
    const run = () => runWithSave({ dirty: !saved, onSave, action: fetchSample });
    const label = t('studio_apps_bi.connectors.test_it', 'Test it');
    return (
        <div className="flex flex-col gap-2 border-t pt-3 border-[var(--border-default)]">
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={run}
                    disabled={disabled || !appId || !!problem || state?.status === 'running'}
                    className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 border-[var(--border-default)] text-[var(--text-primary)]"
                >
                    {state?.status === 'running' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Plug className="h-3.5 w-3.5" aria-hidden="true" />}
                    {saveFirstLabel(label, !saved, t)}
                </button>
                <span className="text-xs text-[var(--text-tertiary)]">
                    {!appId
                        ? t('studio_apps_bi.connectors.test_open_app', 'Open the app to test this.')
                        : problem
                            ? t('studio_apps_bi.connectors.test_finish_first', 'Finish the connector first.')
                            : t('studio_mail_import.test_hint', 'Reads the mailbox now and shows the newest mail as the rows it would become. Nothing is written.')}
                </span>
            </div>
            <Outcome state={state} />
        </div>
    );
}
