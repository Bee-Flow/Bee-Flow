/**
 * Incognito chat, the parts without a screen (the web's
 * components/chat/incognito/incognitoChat.ts): nothing of the conversation is
 * stored on the server, the messages live on the phone while the chat is
 * open, and the whole history rides with every turn.
 */

import * as Crypto from 'expo-crypto';

import type { TierMap } from './tiers';

/** Tiers that run something stored next to the conversation, which an incognito chat has none of. */
const UNAVAILABLE_TIERS: ReadonlySet<string> = new Set(['swarm']);

/** Whether a tier can run in an incognito chat. */
export function incognitoAllowsTier(tier: string | null | undefined): boolean {
    return !tier || !UNAVAILABLE_TIERS.has(tier);
}

/** The tiers an incognito chat offers: every tier except the ones it cannot run. */
export function incognitoTiers(tiers: TierMap): TierMap {
    return Object.fromEntries(Object.entries(tiers).filter(([key]) => incognitoAllowsTier(key)));
}

/** One incognito session: the key an agent turn keeps its ephemeral conversation under, never stored. */
export interface IncognitoSession {
    sessionId: string;
}

export function newIncognitoSession(): IncognitoSession {
    return { sessionId: Crypto.randomUUID() };
}
