/**
 * a2uiBeeflow.mts: the Bee Flow catalogue pieces of the shared A2UI core that the chat tools use: its id, the
 * Express compiler and the prompts that teach the model both.
 *
 * The core (shared/a2ui) owns them; this module reads them through the namespace so that a core without the
 * Bee Flow catalogue yet (an older branch) degrades to "basic catalogue only, no Express" instead of failing to
 * load. Once every branch carries the core, `coreReady` is always true.
 */
import * as core from '../../shared/a2ui/index.mjs';
import type { A2uiMessage, A2uiState, A2uiError } from '../../shared/a2ui/index.mjs';

export interface ExpressResult { ok: boolean, messages: unknown[], errors: A2uiError[] }
type ExpressCompiler = (text: string, options?: { catalogId?: string, state?: A2uiState }) => ExpressResult;

const loose = core as unknown as {
    BEEFLOW_CATALOG_ID?: string,
    compileA2uiExpress?: ExpressCompiler,
    a2uiExpressPrompt?: (options?: { catalogId?: string }) => string,
    a2uiCatalogPrompt: (options?: { catalogId?: string }) => string,
};

export const coreReady = typeof loose.BEEFLOW_CATALOG_ID === 'string' && typeof loose.compileA2uiExpress === 'function';

export const BEEFLOW_CATALOG_ID: string = loose.BEEFLOW_CATALOG_ID ?? core.BASIC_CATALOG_ID;

/** The Express text as v1.0 envelopes (not yet validated); an error list when the text does not parse. */
export function compileExpress(text: string, state: A2uiState): ExpressResult {
    if (!loose.compileA2uiExpress) return { ok: false, messages: [], errors: [{ code: 'UNSUPPORTED', path: '/express', message: 'Express is not available; send `messages`.' } as unknown as A2uiError] };
    return loose.compileA2uiExpress(text, { catalogId: BEEFLOW_CATALOG_ID, state });
}

/** What teaches the model Express and the Bee Flow catalogue (the plain catalogue reference without a newer core). */
export function expressPrompt(): string {
    if (loose.a2uiExpressPrompt) return loose.a2uiExpressPrompt({ catalogId: BEEFLOW_CATALOG_ID });
    return loose.a2uiCatalogPrompt({ catalogId: BEEFLOW_CATALOG_ID });
}

export type { A2uiMessage };
