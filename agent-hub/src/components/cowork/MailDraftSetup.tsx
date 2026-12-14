/**
 * Set up mail drafts for one label (./mailDraftSetupModel.ts): a name, the agent of the label (its knowledge, tone,
 * instructions and connections are the agent's), the mailbox and which mails, and the instructions every run gets.
 * Saving makes one Cowork task that starts on a mail and leaves a draft in Outlook; it never sends.
 *
 * The same form copies a task for the next label (CoworkTaskDrafts), so a second label is a copy with another agent
 * and mailbox. Two labels that would read the same knowledge base while watching different mailboxes need a tick first.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMicrosoft365Status } from '@/api/queries/microsoft365';
import { useConfirmedCreate } from './useConfirmedCreate';
import { useCoworkAgents } from '@/api/queries/coworkReads';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import { MailTriggerEditor } from './MailTriggerPanel';
import { useDraftMailbox } from './useDraftMailbox';
import { saveErrorMessage } from './mailTrigger';
import { hasDraftGrant, isDraftAgent, isSetupReady, labelOverlaps, setupPayload, type MailDraftSetup as Setup, type SetupAgent } from './mailDraftSetupModel';
import { BTN_PRIMARY, BTN_QUIET, FIELD, META, ROW_ACTIONS } from './task/taskUi';

const LABEL = 'block text-[12px] mb-1 text-[var(--text-secondary)]';

interface Props {
    initial: Setup;
    /** The person's tasks, for the check that two labels do not read the same knowledge. */
    items: CoworkItem[];
    onCreated: (item: CoworkItem) => void;
    onCancel: () => void;
}

interface AgentFieldProps {
    agents: SetupAgent[];
    agent?: SetupAgent;
    onChange: (id: string) => void;
}

function DraftAgentField({ agents, agent, onChange }: AgentFieldProps) {
    const { t } = useTranslation();
    return (
        <div>
            <label className={LABEL} htmlFor="mail-draft-agent">{t('cowork.mail_drafts.agent', 'Agent of this label')}</label>
            <select id="mail-draft-agent" className={FIELD} value={agent?.id ?? ''} onChange={(e) => onChange(e.target.value)}>
                <option value="">{t('cowork.mail_drafts.agent_pick', 'Choose an agent')}</option>
                {agents.map(a => <option key={a.id} value={a.id}>{a.name || a.id}</option>)}
            </select>
            {agent && !isDraftAgent(agent) ? (
                <p className="text-[13px] text-[var(--warning-ink)]" role="status" data-testid="mail-draft-no-access">
                    {agent.config?.tools?.outlook?.mailAccess === 'send_reply'
                        ? t('cowork_routines.mail.draft_only', 'This agent can send replies automatically. Choose an agent with Outlook set to “Draft” so you can review each reply.')
                        : t('cowork.mail_drafts.no_draft_access', 'This agent may not save drafts in Outlook yet: in the agent, set Outlook to "Draft".')}
                </p>
            ) : <p className={META}>{t('cowork.mail_drafts.agent_hint', 'The agent holds what belongs to the label: its knowledge bases, tone of voice, instructions and connections.')}</p>}
        </div>
    );
}

function DraftGrantNotice({ status, granted }: { status: ReturnType<typeof useMicrosoft365Status>; granted: boolean }) {
    const { t } = useTranslation();
    if (status.isError) return (
        <p className={META} role="status">
            {t('cowork_routines.mail.error', 'Bee could not check which mailboxes you can use.')}
            {' '}<button type="button" className="underline" disabled={status.isFetching} onClick={() => void status.refetch()}>{t('cowork_task.retry', 'Try again')}</button>
        </p>
    );
    if (!status.isSuccess || granted) return null;
    return (
        <p className="text-[13px] text-[var(--warning-ink)]" role="status" data-testid="mail-draft-no-grant">
            {t('cowork_routines.mail.draft_access', 'Your Microsoft 365 connection cannot write drafts to this mailbox. Reconnect Microsoft 365 or choose a mailbox with write access.')}
            {' '}
            <a className="underline" href="/app/settings/integrations" target="_blank" rel="noopener noreferrer">{t('cowork.mail_drafts.no_draft_grant_link', 'Open Connections')}</a>
        </p>
    );
}

export default function MailDraftSetup({ initial, items, onCreated, onCancel }: Props) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const { save } = useConfirmedCreate();
    const agents = useCoworkAgents() as SetupAgent[];
    const [setup, setSetup] = useState<Setup>(initial);
    const [mixOk, setMixOk] = useState(false);
    const msStatus = useMicrosoft365Status();
    const agent = agents.find(a => a.id === setup.agentId);
    const overlaps = labelOverlaps(setup, items, agents);
    const create = useMutation({
        mutationFn: () => save(setupPayload(setup, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')),
        onSuccess: (item) => { void client.invalidateQueries({ queryKey: ['cowork'] }); onCreated(item); },
    });
    const access = useDraftMailbox(setup.trigger);
    const grant = hasDraftGrant(msStatus.data, setup.trigger.filter?.mailbox);
    const mayDraft = access.ready && isDraftAgent(agent) && msStatus.isSuccess && !msStatus.isFetching && grant;
    const ready = mayDraft && isSetupReady(setup) && (overlaps.length === 0 || mixOk);
    const set = (patch: Partial<Setup>) => setSetup(s => ({ ...s, ...patch }));

    return (
        <form
            className="flex flex-col gap-3"
            data-testid="mail-draft-setup"
            onSubmit={(e) => { e.preventDefault(); if (ready && !create.isPending) create.mutate(); }}
        >
            <div>
                <label className={LABEL} htmlFor="mail-draft-title">{t('cowork.mail_drafts.title', 'Label')}</label>
                <input id="mail-draft-title" className={FIELD} value={setup.title} maxLength={120}
                    placeholder={t('cowork.mail_drafts.title_placeholder', 'For example: Customer service, brand A')}
                    onChange={(e) => set({ title: e.target.value })} />
            </div>
            <DraftAgentField agents={agents} agent={agent} onChange={(agentId) => { set({ agentId }); setMixOk(false); }} />
            <div className="rounded-lg border border-[var(--border-subtle)]">
                <MailTriggerEditor access={access} disabled={create.isPending} value={setup.trigger} onChange={(trigger) => { set({ trigger }); setMixOk(false); }} />
            </div>
            <div>
                <label className={LABEL} htmlFor="mail-draft-instructions">{t('cowork.mail_drafts.instructions', 'Instructions for every draft')}</label>
                <textarea id="mail-draft-instructions" rows={5} className={`${FIELD} min-h-28! max-h-[50vh] [field-sizing:content] resize-y`} value={setup.instructions} maxLength={8000}
                    onChange={(e) => set({ instructions: e.target.value })} />
            </div>
            {overlaps.length > 0 && (
                <div className="text-[13px] text-[var(--warning-ink)]" data-testid="mail-draft-overlap">
                    <p>{t('cowork.mail_drafts.overlap', 'This agent reads a knowledge base that {tasks} also reads, for another mailbox. Facts of one label could end up in the other label’s mail.', { tasks: overlaps.map(o => `“${o.title}”`).join(', ') })}</p>
                    <label className="mt-1 flex items-center gap-2 text-[var(--text-primary)]">
                        <input type="checkbox" checked={mixOk} onChange={(e) => setMixOk(e.target.checked)} />
                        {t('cowork.mail_drafts.overlap_ok', 'That is intended: the knowledge is shared by both labels')}
                    </label>
                </div>
            )}
            {access.ready && <DraftGrantNotice status={msStatus} granted={grant} />}
            <p className={META}>{t('cowork.mail_drafts.never_sends', 'Bee only saves a draft in Outlook. A colleague reads it, changes it and sends it.')}</p>
            {create.error && <p role="alert" className="text-[13px] text-[var(--error-ink)]">{saveErrorMessage(create.error, t)}</p>}
            <div className={ROW_ACTIONS}>
                <button type="submit" className={BTN_PRIMARY} disabled={!ready || create.isPending} data-testid="mail-draft-save">
                    {t('cowork.mail_drafts.save', 'Start preparing drafts')}
                </button>
                <button type="button" className={BTN_QUIET} onClick={onCancel}>{t('cowork.mail_drafts.cancel', 'Cancel')}</button>
            </div>
        </form>
    );
}
