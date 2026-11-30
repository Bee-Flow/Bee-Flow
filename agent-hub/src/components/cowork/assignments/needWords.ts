/**
 * What waits for the member, as one line and one button, for the notifications drawer's "Waiting for you"
 * (components/shell/notifications/NotificationDrawer.tsx): "Approve: send “Weekly summary”" · Review. The full card with
 * its own actions is on the Cowork page and the assignment's page; the line only says what it is and opens it there.
 */
import type { NeedCardData } from '../coworkNeedsModel';
import type { TranslateFn } from '@/hooks/useTranslation';

export interface NeedLine {
    text: string;
    action: string;
    /** Open the assignment at its steps (a check or a fix of the steps), else at its overview. */
    focus?: 'steps';
}

export function needLine(need: Pick<NeedCardData, 'kind' | 'title' | 'desk'>, t: TranslateFn): NeedLine {
    const title = need.title || t('assignments.untitled', 'Untitled assignment');
    const review = t('assignments.need.review', 'Review');
    const open = t('assignments.need.open', 'Open');
    switch (need.kind) {
        case 'send': return { text: t('assignments.need.send', 'Approve: send “{title}”', { title }), action: review };
        case 'review': return { text: t('assignments.need.question', 'Bee has a question about “{title}”', { title }), action: t('assignments.need.answer', 'Answer') };
        case 'check': return { text: t('assignments.need.check', 'Check the steps of “{title}”', { title }), action: review, focus: 'steps' };
        case 'first_test': return { text: t('assignments.need.first_test', 'Test “{title}” once before it runs', { title }), action: open, focus: 'steps' };
        case 'sign_in': return { text: t('assignments.need.sign_in', '“{title}” needs you to sign in again', { title }), action: open };
        case 'setup': return { text: t('assignments.need.setup', '“{title}” could not be set up', { title }), action: open };
        case 'invitation': return { text: t('assignments.need.invitation', 'Invitation to work together on “{title}”', { title }), action: open };
        case 'hand_off': return { text: t('assignments.need.hand_off', 'A colleague asks for the result of “{title}”', { title }), action: review };
        default: return { text: t('assignments.need.fix', '“{title}” needs your attention', { title }), action: open };
    }
}
