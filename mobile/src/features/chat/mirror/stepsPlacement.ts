// GENERATED from agent-hub/src/components/chat/MessageItem/stepsPlacement.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * Where the steps of an answer are shown: live above the answer while it is being written, and once it is finished
 * only inside "How I got this answer" under it, so they are never told twice.
 *
 * Two kinds of finished answer keep them above. One that failed: the error card says what went wrong, and the steps
 * beside it are how the person sees how far the turn got. One that was cut off (stopped by the person, or at the
 * length limit): the steps show where it stopped, next to the note that offers to go on. And where the panel itself
 * is not shown (an answer without text, simple mode) they stay above as well, or they would be gone.
 *
 * Pure, so the phone runs the same rule (mobile/src/features/chat/mirror).
 */
import type { TranslateFn } from '@/core/i18n';
import { say } from './stepText';

export interface StepsPlaceFacts {
    /** The answer is still being written. */
    streaming: boolean;
    /** The turn ended in an error. */
    failed: boolean;
    /** The answer stopped before its end: the person stopped it, or it reached the length limit. */
    cutOff: boolean;
    /** "How I got this answer" is shown under this answer. */
    traceShown: boolean;
}

export function stepsInTrace({ streaming, failed, cutOff, traceShown }: StepsPlaceFacts): boolean {
    return !streaming && !failed && !cutOff && traceShown;
}

/** "1 action", "3 actions": the number of steps, counted as the step list counts them. */
export function actionsLabel(count: number, t: TranslateFn | null): string {
    return count === 1
        ? say(t, 'chat_steps.actions_one', '1 action')
        : say(t, 'chat_steps.actions_other', '{count} actions', { count });
}
