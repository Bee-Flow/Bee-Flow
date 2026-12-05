/**
 * The offer Cowork makes after a turn it noticed the person repeats: the weekday it noticed and the message that
 * is the brief (the last thing the person asked). Nothing while an answer is being written.
 */

import type { ChatMessage } from '@/features/chat';
import { useTurn, type AgentTurn, type TurnSource } from '@/shared/stream';

export interface CoworkOffer {
    /** The question it is about, so a new turn gets a new offer. */
    id: string;
    weekday: number;
    brief: string;
}

/** `messages` newest first, as the transcript keeps them. */
export function useCoworkOffer(store: TurnSource<AgentTurn>, streaming: boolean, messages: readonly ChatMessage[]): CoworkOffer | null {
    const weekday = useTurn(store, (turn) => turn.coworkWeekday);
    const asked = messages.find((m) => m.role === 'user');
    if (weekday === null || streaming || !asked) return null;
    return { id: asked.id, weekday, brief: asked.content };
}
