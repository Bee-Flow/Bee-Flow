/**
 * A change its owner asked Bee for, tested and ready: what it will be, who it then reaches, and the yes or no. The one
 * place this is decided on the assignment's page, under Bee and in the advanced view alike; the two buttons stay in
 * sight while what is above them scrolls.
 */
import { useLayoutEffect, useRef } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import CoworkProposalDetails from '../CoworkProposalDetails';
import type { PlanDraft } from '@/api/coworkPlan.types';
import { parameterLabel } from './parameterLabel';
import { recipientWord } from './coworkTaskSendsModel';
import { BTN_PRIMARY, BTN_QUIET, CARD, CARD_HEAD, Failure, META, ROW_ACTIONS } from './taskUi';
import type { TaskConversation } from './useTaskConversation';

export default function ProposalReview({ chat, draft, t }: { chat: TaskConversation; draft?: PlanDraft | null; t: TranslateFn }) {
    const { proposal } = chat;
    const box = useRef<HTMLElement>(null);
    const id = proposal?.id;
    // It is asked the moment it is ready: brought into sight, whatever was on screen.
    useLayoutEffect(() => {
        const el = box.current;
        if (id && typeof el?.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
    }, [id]);
    if (!proposal) return null;
    const to = (proposal.recipients ?? []).map((who) => recipientWord(who, t)).filter(Boolean);
    return <section ref={box} className={`${CARD} cowork-review`} aria-labelledby="cowork-change-h" data-testid="cowork-task-change-review">
        <h2 id="cowork-change-h" className={`${CARD_HEAD} m-0`}>{t('cowork_task.orb.review', 'Apply this tested change?')}</h2>
        {to.length > 0 && <p className={META}>{t('cowork_task.change.sends_to', 'It sends to: {who}', { who: to.join(', ') })}</p>}
        {proposal.parameterChanges?.map((p) => <p className="m-0 break-words" key={JSON.stringify([p.stepId, p.field])}>{parameterLabel(p, draft, t)} · {p.before} → {p.value}</p>)}
        <CoworkProposalDetails proposal={proposal} t={t} compact />
        <div className={`cowork-decision ${ROW_ACTIONS}`}>
            <button type="button" className={BTN_PRIMARY} disabled={!!chat.deciding} onClick={() => chat.approve()}>{t('cowork_task.tested.approve', 'Approve')}</button>
            <button type="button" className={BTN_QUIET} disabled={!!chat.deciding} onClick={() => chat.discard()}>{t('cowork_task.edit.discard', 'Discard proposal')}</button>
            <Failure error={chat.decideError} t={t} />
        </div>
    </section>;
}
