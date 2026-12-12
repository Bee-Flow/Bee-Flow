import { useContext, useState } from 'react';
import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import FormField from '@/components/shared/FormField';
import useTranslation from '@/hooks/useTranslation';
import { useOptionalSession } from '@/authedApp/SessionContext';
import { readReportDelivery } from '@/api/studioReports';
import useConnectors, { type ConnectorSummary } from '../bi/useConnectors';
import { INPUT_CLS } from '../inspector/panels/kit';
import { parseRecipients, type ReportMail } from '../state/reportDeliveryOps';

// For menus that render outside a QueryClientProvider (their tests); without an app id it never fetches.
const SPARE_CLIENT = new QueryClient();

/** Whether report delivery is on for the app's organisation (STUDIO_REPORT_DELIVERY_ENABLED); false until the server said so. */
export function useReportDeliveryAvailable(appId: string | null | undefined, given?: boolean): boolean {
    const asked = useQuery({
        queryKey: ['studio-app-report-delivery', appId], enabled: given === undefined && !!appId, staleTime: 60_000, retry: false,
        queryFn: () => readReportDelivery(String(appId)),
    }, useContext(QueryClientContext) ?? SPARE_CLIENT);
    return given ?? asked.data?.available === true;
}

export interface ReportMailState {
    recipientsText: string;
    setRecipientsText: (text: string) => void;
    connectorId: string;
    setConnectorId: (id: string) => void;
    mailboxes: ConnectorSummary[];
    /** The mail as the step stores it, or null while an address or the mailbox is missing. */
    mail: ReportMail | null;
}

/**
 * Who gets a report and the mailbox it is sent from. The addresses start with the signed-in owner's own
 * (or what is already set), the mailbox with the app's first mailbox connection.
 */
export function useReportMail(appId: string | null | undefined, initial?: ReportMail | null): ReportMailState {
    const own = useOptionalSession()?.user?.email;
    const [recipientsText, setRecipientsText] = useState(() => (initial?.recipients.length ? initial.recipients.join(', ') : (typeof own === 'string' ? own : '')));
    const [chosen, setConnectorId] = useState(initial?.connectorId ?? '');
    const { connectors } = useConnectors(appId);
    const mailboxes = connectors.filter((c) => c.kind === 'mailbox');
    const connectorId = chosen && mailboxes.some((m) => m.id === chosen) ? chosen : (mailboxes[0]?.id ?? '');
    const recipients = parseRecipients(recipientsText);
    return {
        recipientsText, setRecipientsText, connectorId, setConnectorId, mailboxes,
        mail: recipients.length && connectorId ? { recipients, connectorId } : null,
    };
}

/** The two fields of a mailed report: the addresses, and the mailbox it goes out from (or where to connect one). */
export default function ReportMailFields({ state, disabled = false }: { state: ReportMailState; disabled?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-3">
            <FormField label={t('studio_reports.delivery_ui.recipients', 'Who gets it')} hint={t('studio_reports.delivery_ui.recipients_hint', 'E-mail addresses of people in your organisation, separated by commas.')}>
                <input
                    type="text" className={INPUT_CLS} value={state.recipientsText} disabled={disabled} spellCheck={false}
                    onChange={(e) => state.setRecipientsText(e.target.value)}
                    aria-label={t('studio_reports.delivery_ui.recipients', 'Who gets it')}
                />
            </FormField>
            {state.mailboxes.length ? (
                <FormField label={t('studio_reports.delivery_ui.mailbox', 'Sent from')}>
                    <select className={INPUT_CLS} value={state.connectorId} disabled={disabled} onChange={(e) => state.setConnectorId(e.target.value)} aria-label={t('studio_reports.delivery_ui.mailbox', 'Sent from')}>
                        {state.mailboxes.map((m) => <option key={m.id} value={m.id}>{m.name || t('studio_apps_bi.connectors.kind_mailbox_label', 'My mailbox')}</option>)}
                    </select>
                </FormField>
            ) : (
                <p className="text-xs text-[var(--warning)]" role="status" data-testid="report-no-mailbox">
                    {t('studio_reports.delivery_ui.no_mailbox', 'Connect your mailbox first: Data > Connectors > My mailbox. The report is sent from it.')}
                </p>
            )}
        </div>
    );
}
