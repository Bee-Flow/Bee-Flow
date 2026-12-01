/**
 * Changing the steps from the Steps tab: one setting of a step, or a change in words. Bee works it out and tests it,
 * and it is decided on right here (./ProposalReview.tsx), as everywhere else.
 */
import { useState } from 'react';
import type { PlanDraft, PlanParameter } from '@/api/coworkPlan.types';
import ProposalReview from './ProposalReview';
import { parameterLabel } from './parameterLabel';
import { ROWS } from './taskRows';
import { BTN_QUIET, FIELD, FoldRow, LABEL } from './taskUi';
import type { TaskConversation } from './useTaskConversation';
import type { TranslateFn } from '@/hooks/useTranslation';

interface FormProps { chat: TaskConversation; draft: PlanDraft; live: boolean; onAsked: () => void; t: TranslateFn }

function ChangeForm({ chat, draft, live, onAsked, t }: FormProps) {
    const [instruction, setInstruction] = useState('');
    const [parameter, setParameter] = useState<PlanParameter | null>(null);
    const fields = draft.parameters ?? [];
    const label = (p: PlanParameter) => parameterLabel(p, draft, t);
    const pick = (next: PlanParameter | null) => { setParameter(next); setInstruction(next?.value ?? ''); };
    const ready = !live && !chat.busy && !!instruction.trim() && instruction.trim() !== parameter?.value;
    return <form className="flex flex-col items-start gap-3" onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        chat.request(parameter ? { parameter: { ...parameter, before: parameter.value, value: instruction.trim() } } : { instruction: instruction.trim() });
        onAsked();
    }}>
        {fields.length > 0 && <label className={`${LABEL} w-full`}>{t('cowork_task.param.choose', 'What do you want to change?')}
            <select className={FIELD} value={parameter ? fields.findIndex((p) => p.field === parameter.field && p.stepId === parameter.stepId) : -1}
                onChange={(e) => pick(fields[Number(e.target.value)] ?? null)}>
                <option value={-1}>{t('cowork_task.param.describe', 'Describe a change')}</option>
                {fields.map((p, i) => <option key={JSON.stringify([p.stepId, p.field])} value={i}>{label(p)}</option>)}
            </select>
        </label>}
        <label className={`${LABEL} w-full`}>{parameter ? label(parameter) : t('cowork_task.edit.request', 'What should the steps do differently?')}
            <textarea className={FIELD} rows={2} value={instruction} maxLength={2000} onChange={(e) => setInstruction(e.target.value)} /></label>
        <button type="submit" className={BTN_QUIET} disabled={!ready}>{t('cowork_task.change.ask', 'Work it out and test it')}</button>
    </form>;
}

export default function CoworkTaskChange({ chat, approved, draft, live, t }: { chat: TaskConversation; approved: boolean; draft?: PlanDraft | null; live: boolean; t: TranslateFn }) {
    const [open, setOpen] = useState(false);
    if (chat.proposal && !live) return <ProposalReview chat={chat} draft={draft} t={t} />;
    // Before their first approval the steps follow the sentence under Settings: there is nothing to change beside it.
    if (!draft || !approved) return null;
    return <div className={ROWS}>
        <FoldRow id="change" label={t('cowork_task.change.label', 'Change the steps')} open={open} onToggle={(next) => setOpen(next !== null)}>
            <ChangeForm chat={chat} draft={draft} live={live} onAsked={() => setOpen(false)} t={t} />
        </FoldRow>
    </div>;
}
