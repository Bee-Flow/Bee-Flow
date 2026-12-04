/**
 * A conversation with Bee about one task, as the phone holds it: the lines on screen, the six Bee is told again, what
 * Bee's reply asks of the phone, and a failure in the words of the web's task/useTaskConversation.ts. Bee answers in
 * text; a reply that asks for a change of the steps is worked out as a proposal, only for approved steps and only when
 * nothing else is going on. Every other action of the reply opens a part of the web page; on the phone its answer is
 * the whole of it.
 */

import { OfflineError } from '@/core/api/client';
import { describeError } from '@/core/api/errors';
import type { TranslateFn } from '@/core/i18n';

export interface CoworkMessage {
    role: 'user' | 'assistant';
    text: string;
}

/** Bee's reply (server usecases/coworkConversation): the text, what to do, and suggested answers. */
export interface CoworkReply {
    answer: string;
    action: string;
    instruction: string;
    responses: string[];
}

/** How many lines Bee is told again, and how long each may be (the server's ConversationBody). */
const HISTORY = 6;
const LINE_CHARS = 2000;

export function historyOf(messages: readonly CoworkMessage[]): CoworkMessage[] {
    return messages.slice(-HISTORY).map(({ role, text }) => ({ role, text: text.slice(0, LINE_CHARS) }));
}

/** What a change Bee worked out can be: asked for, or why not now. */
export type ChangeWay = 'request' | 'busy' | 'first' | 'no_steps' | 'not_approved';

export function changeWay(facts: { upToDate: boolean | undefined; live: boolean; busy: boolean; openChange: boolean }): ChangeWay {
    if (facts.upToDate === undefined) return 'no_steps';
    if (facts.live || facts.busy) return 'busy';
    if (facts.openChange) return 'first';
    return facts.upToDate ? 'request' : 'not_approved';
}

const NOT_NOW: Readonly<Record<Exclude<ChangeWay, 'request'>, readonly [string, string]>> = {
    no_steps: ['cowork_task.talk.no_steps', 'I could not load the steps, so I cannot change them now. Try again in a moment.'],
    busy: ['cowork_task.orb.wait_edit', 'I can change the steps when the current work finishes.'],
    first: ['cowork_task.talk.change_first', 'A change is ready and waits for your yes. Approve or discard it first.'],
    not_approved: ['mobile.cowork.talk.approve_first', 'Approve the steps first, then I can change them. Changing the instructions is done on the web.'],
};

export function notNowLine(way: Exclude<ChangeWay, 'request'>, t: TranslateFn): string {
    const [key, en] = NOT_NOW[way];
    return t(key, en);
}

/** A failure as a person reads it: cut off, offline, or the server's own sentence. */
export function failureLine(error: unknown, t: TranslateFn): string {
    if (error instanceof Error && error.name === 'ReplyInterrupted') return t('cowork_task.talk.interrupted', 'My answer was cut off. Send it again.');
    if (error instanceof OfflineError) return t('cowork_task.talk.offline', 'I could not be reached. Check your connection and send it again.');
    return describeError(error).message || t('cowork_task.failed', 'That did not work. Try again.');
}
