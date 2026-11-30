/**
 * "Try with an example mail" (POST /api/cowork/:id/mail-drafts/try, server/usecases/coworkMailDraftTry.mts): the agent
 * writes the draft it would save for this mail, as a run of the task. Outlook is not touched and nothing is sent; in a
 * try the agent reads the knowledge bases only.
 */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import { BTN_LINK, BTN_QUIET, FIELD, Failure, META, ROW_ACTIONS } from './taskUi';
import type { TranslateFn } from '@/hooks/useTranslation';

const LABEL = 'block text-[12px] mb-1 text-[var(--text-secondary)]';

export default function MailDraftTry({ coworkId, t }: { coworkId: string; t: TranslateFn }) {
    const client = useQueryClient();
    const [open, setOpen] = useState(false);
    const [subject, setSubject] = useState('');
    const [body, setBody] = useState('');
    const [started, setStarted] = useState(false);
    const go = useMutation({
        mutationFn: () => apiJson('POST /api/cowork/{id}/mail-drafts/try', { params: { id: coworkId }, body: { subject: subject.trim(), body: body.trim() } }),
        onSuccess: () => { setStarted(true); setOpen(false); void client.invalidateQueries({ queryKey: ['cowork'] }); },
    });
    if (!open) {
        return (
            <div>
                <button type="button" className={BTN_LINK} onClick={() => { setOpen(true); setStarted(false); }} data-testid="cowork-task-drafts-try">
                    {t('cowork_task.drafts.try', 'Try with an example mail')}
                </button>
                {started && <p role="status" className={META}>{t('cowork_task.drafts.try_started', 'The try is running. The draft it would save appears under Runs; nothing goes to Outlook.')}</p>}
            </div>
        );
    }
    return (
        <form className="flex flex-col gap-2" data-testid="cowork-task-drafts-try-form"
            onSubmit={(e) => { e.preventDefault(); if (body.trim() && !go.isPending) go.mutate(); }}>
            <div>
                <label className={LABEL} htmlFor="mail-try-subject">{t('cowork_task.drafts.try_subject', 'Subject')}</label>
                <input id="mail-try-subject" className={FIELD} value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div>
                <label className={LABEL} htmlFor="mail-try-body">{t('cowork_task.drafts.try_body', 'The mail')}</label>
                <textarea id="mail-try-body" className={`${FIELD} min-h-[120px]`} value={body} maxLength={20000} onChange={(e) => setBody(e.target.value)} />
            </div>
            <p className={META}>{t('cowork_task.drafts.try_hint', 'Use an example without real customer data. In a try the agent reads its knowledge bases only, not your connections.')}</p>
            <div className={ROW_ACTIONS}>
                <button type="submit" className={BTN_QUIET} disabled={!body.trim() || go.isPending}>{t('cowork_task.drafts.try_go', 'Write the draft')}</button>
                <button type="button" className={BTN_LINK} onClick={() => setOpen(false)}>{t('cowork.mail_drafts.cancel', 'Cancel')}</button>
            </div>
            <Failure error={go.error} t={t} />
        </form>
    );
}
