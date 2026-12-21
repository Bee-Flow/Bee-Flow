/**
 * The Privacy Shield side of page pictures: whether covering applies to this call, and the real
 * dependencies of the mask plan (./mask.mts).
 *
 *   shieldStateOf(shield)
 *       { on, unknown } — off for null (no shield applies) or a shield with enabled false; on for an
 *       enabled shield; when the caller holds no resolved shield at all (undefined, or an object
 *       without an `enabled` flag), covering applies with the default categories: a picture never
 *       goes uncovered because a setting could not be read.
 *   realMaskDeps({ shield, conversationId, expectedTokens })
 *       detect   detectPii on one page's text under the organisation's categories and threshold.
 *                No detector, a degraded answer, a custom-types answer without the guard, or an
 *                error all come back as { ok: false }: the chat's text path continues without a
 *                detector, a picture does not.
 *       tokenise tokenizeText seeded with the conversation's map, merged back into it, so a value
 *                new on this page gets the next free token and later turns resolve it like the text.
 *       tokenMap the conversation's map (loaded from the database after a restart).
 */
import { createRequire } from 'node:module';
import type { DetectOutcome, Entity, MaskDeps } from './mask.mts';

const nodeRequire = createRequire(import.meta.url);

export interface ShieldLike {
    enabled?: unknown;
    scanChatModel?: unknown;
    piiDetectionAction?: unknown;
    privacyAction?: unknown;
    piiDetectionConfidenceThreshold?: unknown;
    piiDetectionCategories?: unknown;
}

export interface ShieldState { on: boolean; unknown: boolean; shield: ShieldLike | null }

/**
 * Covering applies unless the turn's resolved shield says it is off: null is "no shield applies
 * to this person" (the chat's text path scans nothing then either), an object follows its
 * `enabled` flag. Anything else (not resolved, an object without the flag) counts as on.
 */
export function shieldStateOf(shield: unknown): ShieldState {
    if (shield === null) return { on: false, unknown: false, shield: null };
    if (shield && typeof shield === 'object' && typeof (shield as ShieldLike).enabled === 'boolean') {
        const s = shield as ShieldLike;
        return { on: s.enabled === true && s.scanChatModel !== false, unknown: false, shield: s };
    }
    return { on: true, unknown: true, shield: null };
}

/** The policy blocks personal data instead of replacing it (the attachment scanner's own reading). */
export function blocksPersonalData(shield: ShieldLike | null): boolean {
    if (!shield) return false;
    if (shield.piiDetectionAction === 'block') return true;
    if (shield.piiDetectionAction === 'tokenize' || shield.piiDetectionAction === 'redact') return false;
    return shield.privacyAction === 'block';
}

interface DetectResult { entities?: Entity[]; degraded?: unknown; guardAbsent?: unknown }
type Detect = (text: string, categories: string[] | null, threshold?: number, opts?: Record<string, unknown>) => Promise<DetectResult | null>;

/** Read a detection answer the strict way: anything short of a full answer is a failure. */
export function strictOutcome(result: DetectResult | null | undefined): DetectOutcome {
    if (!result || result.degraded || result.guardAbsent) return { ok: false };
    return { ok: true, entities: Array.isArray(result.entities) ? result.entities : [] };
}

export interface RealMaskInput {
    state: ShieldState;
    conversationId: string | null;
    expectedTokens?: MaskDeps['expectedTokens'];
}

/** The mask plan's dependencies on the real detector and token maps. */
export async function realMaskDeps(input: RealMaskInput): Promise<MaskDeps> {
    const pii = nodeRequire('../../privacy/piiDetection') as { detectPii: Detect; tokenizeText: (t: string, e: Entity[], m: Record<string, string>) => { tokenMap: Record<string, string> } };
    const { selectedPiiCategories } = nodeRequire('../../privacy/customTypes/plan') as { selectedPiiCategories: (s: unknown) => string[] | null };
    const maps = nodeRequire('../../dlp/dlpTokenMaps') as { getConversationTokenMapAsync: (id: string) => Promise<Record<string, string>> };
    const { mergeTokenMap } = nodeRequire('../../dlp/dlpRunner') as { mergeTokenMap: (id: string, m: Record<string, string>) => void };
    const { shield } = input.state;
    const categories = shield ? selectedPiiCategories(shield) : null;
    const threshold = typeof shield?.piiDetectionConfidenceThreshold === 'number' ? shield.piiDetectionConfidenceThreshold : undefined;
    const tokenMap: Record<string, string> = input.conversationId ? { ...await maps.getConversationTokenMapAsync(input.conversationId) } : {};
    return {
        tokenMap,
        blockPolicy: blocksPersonalData(shield),
        ...(input.expectedTokens ? { expectedTokens: input.expectedTokens } : {}),
        async detect(text) {
            try {
                return strictOutcome(await pii.detectPii(text, categories, threshold, { priority: 'interactive' }));
            } catch {
                return { ok: false };
            }
        },
        tokenise(text, entities) {
            const { tokenMap: fresh } = pii.tokenizeText(text, entities, tokenMap);
            if (input.conversationId && Object.keys(fresh).length) mergeTokenMap(input.conversationId, fresh);
            Object.assign(tokenMap, fresh);
            return fresh;
        },
    };
}
