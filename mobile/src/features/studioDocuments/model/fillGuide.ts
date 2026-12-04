/**
 * The sentence at the top of a fill-in form that says the one thing to do
 * next (the web's documents/fill/FillGuide.tsx), with its keys, so the phone
 * and the web say the same for the same state.
 */

import type { TranslateFn } from '@/core/i18n';
import { nOf } from '@/shared/lib/plural';

import type { GuideStep } from './fillTeam';

export interface GuideContext {
    /** The document is a project's: colleagues fill it in too. */
    inProject: boolean;
    /** The form sits under an answer of the assistant. */
    withAssistant: boolean;
}

function missingText(step: Extract<GuideStep, { kind: 'missing' }>, ctx: GuideContext, t: TranslateFn): string {
    const count = nOf(t, 'chat_templates.guide_missing', step.count, ['1 required field is still empty.', '{count} required fields are still empty.']);
    let waiting = '';
    if (step.waiting > 0 && step.count === 1) waiting = ` ${t('chat_templates.guide_waiting_only', 'A colleague was asked for it.')}`;
    else if (step.waiting > 0) {
        waiting = ` ${nOf(t, 'chat_templates.guide_waiting', step.waiting, ['1 of them is asked of a colleague.', '{count} of them are asked of colleagues.'])}`;
    }
    let how = nOf(t, 'chat_templates.guide_how_form', step.count, ['Fill it in under “Still needed”.', 'Fill them in under “Still needed”.']);
    if (ctx.inProject) {
        how = nOf(t, 'chat_templates.guide_how_project', step.count, [
            'Fill it in under “Still needed”, or ask a colleague at the field.',
            'Fill them in under “Still needed”, or ask a colleague at the field.',
        ]);
    } else if (ctx.withAssistant) {
        how = nOf(t, 'chat_templates.guide_how_chat', step.count, [
            'Fill it in under “Still needed”, or tell the assistant in the chat.',
            'Fill them in under “Still needed”, or tell the assistant in the chat.',
        ]);
    }
    return `${count}${waiting} ${how}`;
}

export function guideText(step: GuideStep, ctx: GuideContext, t: TranslateFn): string {
    switch (step.kind) {
        case 'readOnly':
            return t('chat_templates.form_read_only', 'You can read this document, but not change it.');
        case 'done':
            return ctx.inProject
                ? t('chat_templates.guide_done_project', 'Finished. Download it, or put it in a folder of the project.')
                : t('chat_templates.guide_done', 'Finished. Download it, or save it in a project.');
        case 'asked':
            return nOf(t, 'chat_templates.guide_asked', step.count, [
                'A colleague is waiting for 1 field from you. It is at the top, under “Asked of you”.',
                'Colleagues are waiting for {count} fields from you. They are at the top, under “Asked of you”.',
            ]);
        case 'missing':
            return missingText(step, ctx, t);
        case 'remarks':
            return nOf(t, 'chat_templates.guide_remarks', step.count, [
                'The check has 1 remark. Look at it at its field, then finish.',
                'The check has {count} remarks. Go through them at their fields, then finish.',
            ]);
        case 'check':
            return t('chat_templates.guide_check', 'Everything needed is filled in. Next: let Bee check it, then finish.');
        default:
            return step.checked
                ? t('chat_templates.guide_finish', 'Checked, nothing left to do. You can finish it.')
                : t('chat_templates.guide_finish_unchecked', 'Everything needed is filled in. You can finish it.');
    }
}

export type GuideTone = 'info' | 'warning' | 'success';

/** The banner's tone: someone is waiting, something is to be done, everything is done. */
export function guideTone(step: GuideStep): GuideTone {
    if (step.kind === 'asked') return 'warning';
    if (step.kind === 'done' || step.kind === 'finish') return 'success';
    return 'info';
}
