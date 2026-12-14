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
import { MailTriggerEditor, useMailAccess } from './MailTriggerPanel';
import { saveErrorMessage } from './mailTrigger';
import { canDraft, draftGrantMissing, isSetupReady, knowsAccess, labelOverlaps, setupPayload, type MailDraftSetup as Setup, type SetupAgent } from './mailDraftSetupModel';
import { BTN_PRIMARY, BTN_QUIET, FIELD, META, ROW_ACTIONS } from './task/taskUi';

const LABEL = 'block text-[12px] mb-1 text-[var(--text-secondary)]';

interface Props {
    initial: Setup;
    /** The person's tasks, for the check that two labels do not read the same knowledge. */
    items: CoworkItem[];
    onCreated: (item: CoworkItem) => void;
    onCancel: () => void;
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
    const access = useMailAccess(setup.trigger);
    const ready = access.ready && isSetupReady(setup) && (overlaps.length === 0 || mixOk);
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
            <div>
                <label className={LABEL} htmlFor="mail-draft-agent">{t('cowork.mail_drafts.agent', 'Agent of this label')}</label>
                <select id="mail-draft-agent" className={FIELD} value={setup.agentId} onChange={(e) => { set({ agentId: e.target.value }); setMixOk(false); }}>
                    <option value="">{t('cowork.mail_drafts.agent_pick', 'Choose an agent')}</option>
                    {agents.map(a => <option key={a.id} value={a.id}>{a.name || a.id}</option>)}
                </select>
                <p className={META}>{t('cowork.mail_drafts.agent_hint', 'The agent holds what belongs to the label: its knowledge bases, tone of voice, instructions and connections.')}</p>
                {agent && knowsAccess(agent) && !canDraft(agent) && (
                    <p className="text-[13px] text-[var(--warning-ink)]" role="status" data-testid="mail-draft-no-access">
                        {t('cowork.mail_drafts.no_draft_access', 'This agent may not save drafts in Outlook yet: in the agent, set Outlook to "Draft".')}
                    </p>
                )}
            </div>
            {draftGrantMissing(msStatus.data) && (
                <p className="text-[13px] text-[var(--warning-ink)]" role="status" data-testid="mail-draft-no-grant">
                    {t('cowork.mail_drafts.no_draft_grant', 'Your Microsoft 365 connection cannot write to your mailbox, so drafts cannot be saved. Reconnect Microsoft 365 in Settings → Connections; your Microsoft administrator may need to approve it.')}
                    {' '}
                    <a className="underline" href="/app/settings/integrations" target="_blank" rel="noopener noreferrer">{t('cowork.mail_drafts.no_draft_grant_link', 'Open Connections')}</a>
                </p>
            )}
            <div className="rounded-lg border border-[var(--border-subtle)]">
                <MailTriggerEditor access={access} disabled={create.isPending} value={setup.trigger} onChange={(trigger) => { set({ trigger }); setMixOk(false); }} />
            </div>
            <div>
                <label className={LABEL} htmlFor="mail-draft-instructions">{t('cowork.mail_drafts.instructions', 'Instructions for every draft')}</label>
                <textarea id="mail-draft-instructions" className={`${FIELD} min-h-[120px]`} value={setup.instructions} maxLength={8000}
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
