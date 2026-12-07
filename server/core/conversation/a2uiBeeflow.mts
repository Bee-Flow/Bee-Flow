/**
 * a2uiBeeflow.mts: the Bee Flow catalogue pieces of the shared A2UI core that the chat tools use: its id, the
 * Express compiler and the prompt that teaches the model both. The core (shared/a2ui) owns them.
 */
import { BEEFLOW_CATALOG_ID, compileA2uiExpress, a2uiExpressPrompt } from '../../shared/a2ui/index.mjs';
import type { A2uiMessage, A2uiState, A2uiError } from '../../shared/a2ui/index.mjs';

export interface ExpressResult { ok: boolean, messages: unknown[], errors: A2uiError[] }

export { BEEFLOW_CATALOG_ID };

/** The Express text as v1.0 envelopes, validated against the Bee Flow catalogue; an error list when it does not compile. */
export function compileExpress(text: string, state: A2uiState): ExpressResult {
    return compileA2uiExpress(text, { catalogId: BEEFLOW_CATALOG_ID, state }) as ExpressResult;
}

/** What teaches the model Express and the Bee Flow catalogue. */
export function expressPrompt(): string {
    return a2uiExpressPrompt({ catalogId: BEEFLOW_CATALOG_ID });
}

export type { A2uiMessage };
