import { useState } from 'react';
import Modal from '@/components/shared/Modal';
import Button from '@/components/shared/Button';
import useTranslation from '@/hooks/useTranslation';
import { sendProblemReport, type ReportPrefill } from '@/api/queries/problemReports';

/**
 * "Report a problem": one text box, one optional switch, and the member's own administrators get it inside Bee Flow.
 * What is added by itself (the page, the app version, reference numbers of recent errors, timings) is said on screen,
 * and the conversation only goes along when the member switches it on (never offered in an incognito chat: the
 * caller passes no `conversation` there). A send that did not arrive keeps the text and says so.
 */
interface ReportProblemDialogProps {
    open: boolean;
    onClose: () => void;
    prefill?: ReportPrefill;
}

type Phase = 'edit' | 'sending' | 'sent' | 'failed';

/** The address of the page the member is on (path only: no query string, no host). */
const currentScreen = () => (typeof window === 'undefined' ? '' : window.location.pathname);

export default function ReportProblemDialog({ open, onClose, prefill }: ReportProblemDialogProps) {
    const { t } = useTranslation();
    const [comment, setComment] = useState('');
    const [withConversation, setWithConversation] = useState(false);
    const [phase, setPhase] = useState<Phase>('edit');

    const close = () => {
        // A sent report starts clean next time; a draft that was not sent stays.
        if (phase === 'sent') { setComment(''); setWithConversation(false); }
        setPhase('edit');
        onClose();
    };

    const send = async () => {
        setPhase('sending');
        try {
            await sendProblemReport({ comment: comment.trim(), prefill, withConversation, screen: currentScreen() });
            setPhase('sent');
        } catch {
            setPhase('failed');
        }
    };

    const canAttach = !!prefill?.conversation;
    const footer = phase === 'sent'
        ? <Button onClick={close} data-testid="report-problem-close">{t('common.close', 'Close')}</Button>
        : (
            <>
                <Button variant="ghost" onClick={close}>{t('common.cancel', 'Cancel')}</Button>
                <Button onClick={send} busy={phase === 'sending'} disabled={!comment.trim()} data-testid="report-problem-send">
                    {t('trust.report_send', 'Send to my administrator')}
                </Button>
            </>
        );

    return (
        <Modal open={open} onClose={close} size="md" title={t('trust.report_title', 'Report a problem')} footer={footer}>
            {phase === 'sent' ? (
                <p className="text-sm text-[var(--text-primary)]" role="status" data-testid="report-problem-sent">
                    {t('trust.report_sent', 'Sent to your administrator. You get a notification when it is solved.')}
                </p>
            ) : (
                <ReportForm
                    comment={comment} setComment={setComment} canAttach={canAttach}
                    withConversation={withConversation} setWithConversation={setWithConversation}
                    reference={prefill?.correlationId ?? null} failed={phase === 'failed'}
                />
            )}
        </Modal>
    );
}

interface ReportFormProps {
    comment: string;
    setComment: (v: string) => void;
    canAttach: boolean;
    withConversation: boolean;
    setWithConversation: (v: boolean) => void;
    reference: string | null;
    failed: boolean;
}

function ReportForm({ comment, setComment, canAttach, withConversation, setWithConversation, reference, failed }: ReportFormProps) {
    const { t } = useTranslation();
    return (
        <div className="space-y-3">
            <p className="text-sm text-[var(--text-secondary)]">
                {t('trust.report_intro', 'Your organisation\'s administrator gets this. It stays inside Bee Flow.')}
            </p>
            <label className="block">
                <span className="block text-sm font-medium text-[var(--text-primary)] mb-1">
                    {t('trust.report_question', 'What were you trying to do, and what went wrong?')}
                </span>
                <textarea
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    maxLength={4000}
                    rows={5}
                    className="w-full text-sm p-2 rounded-md bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[var(--text-primary)] resize-y focus:outline-none focus:border-[var(--accent-primary)]"
                    data-testid="report-problem-text"
                />
            </label>
            {canAttach && (
                <label className="flex items-start gap-2 cursor-pointer select-none">
                    <input
                        type="checkbox"
                        checked={withConversation}
                        onChange={(e) => setWithConversation(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[var(--accent-primary)]"
                        data-testid="report-problem-attach"
                    />
                    <span className="text-sm text-[var(--text-primary)]">
                        {t('trust.report_attach', 'Add this conversation')}
                        <span className="block text-xs text-[var(--text-tertiary)]">
                            {t('trust.report_attach_hint', 'Your administrator can read it. It is stored the way your conversations are, and removed automatically after a while.')}
                        </span>
                    </span>
                </label>
            )}
            <p className="text-xs text-[var(--text-tertiary)]">
                {t('trust.report_auto', 'Added by itself: the page you are on, the app version, the reference numbers of recent errors and step timings. No message text, unless you add the conversation.')}
            </p>
            {reference && (
                <p className="text-xs text-[var(--text-tertiary)]" data-testid="report-problem-ref">
                    {t('trust.reference', 'Reference: {ref}', { ref: reference.slice(0, 8) })}
                </p>
            )}
            {failed && (
                <p role="alert" className="text-sm text-[var(--error-ink)]" data-testid="report-problem-failed">
                    {t('trust.report_failed', 'Not sent. Check your connection and try again; your text is still here.')}
                </p>
            )}
        </div>
    );
}
