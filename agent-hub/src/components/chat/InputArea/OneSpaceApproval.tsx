import { Check, ShieldQuestion, X } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import Button from '@/components/shared/Button';
import type { Approval } from './oneSpaceActions';

function heading({ state, label }: Approval, t: TranslateFn) {
    switch (state) {
        case 'pending': return t('chat.draft.awaiting_approval', '{action} — Awaiting Approval', { action: label });
        case 'submitting': return t('chat.draft.executing', 'Executing...');
        case 'completed': return t('chat.draft.done', '{action} ✓', { action: label });
        case 'declined': return t('agent_studio.test.tool_confirm_declined', 'You declined this — it did not run');
        case 'expired': return t('mcp_access.tokens.expired', 'Expired');
        case 'failed': return t('agent_studio.test.tool_confirm_unknown', 'Could not tell whether this ran');
    }
}

/** A local review, kept separate from chat history and any model-generated content. */
export default function OneSpaceApproval({ request }: { request: Approval }) {
    const { t } = useTranslation();
    const waiting = request.state === 'pending';
    const title = heading(request, t);
    return (
        <section role="group" aria-label={title} className="mb-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-2 text-sm text-[var(--text-primary)]">
            <div className="flex items-start gap-2">
                {waiting && <ShieldQuestion className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" aria-hidden />}
                <strong role="status" className="min-w-0 flex-1 break-words font-medium">{title}</strong>
                {!waiting && request.state !== 'submitting' && (
                    <button type="button" className="rounded p-1 hover:bg-[var(--bg-tertiary)]" onClick={request.dismiss}
                        aria-label={t('common.dismiss', 'Dismiss')}><X className="h-4 w-4" aria-hidden /></button>
                )}
            </div>
            {waiting && (
                <>
                    <ul className="my-2 max-h-40 space-y-1 overflow-y-auto rounded-lg bg-[var(--bg-primary)] p-2 text-xs leading-relaxed">
                        {request.summary.map((line, i) => <li className="whitespace-pre-wrap break-words" key={i}>{line}</li>)}
                    </ul>
                    {request.rememberIn && (
                        <p className="mb-2 text-xs leading-relaxed">
                            {t('chat.composer.remember_action', 'Approving this will also allow “{action}” with other details in {app} until you stop sharing or switch chats.',
                                { action: request.label, app: request.rememberIn })}
                        </p>
                    )}
                    <div className="flex flex-wrap justify-end gap-2 text-xs font-medium">
                        <Button variant="secondary" size="sm" onClick={() => request.decide(false)}>
                            {t('agent_studio.test.tool_confirm_decline', 'Do not run it')}
                        </Button>
                        <Button size="sm" icon={Check} onClick={event => {
                            // A script in a neighbouring Nextcloud app must not be able to click approval.
                            if (event.isTrusted && !event.currentTarget.ownerDocument.hidden) request.decide(true);
                        }}>
                            {t('agent_studio.test.tool_confirm_approve', 'Approve and run')}
                        </Button>
                    </div>
                </>
            )}
        </section>
    );
}
