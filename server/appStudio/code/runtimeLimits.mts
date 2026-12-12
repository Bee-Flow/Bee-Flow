/**
 * The limits of the broker that answers app code in the browser (agent-hub
 * runtime/code/capabilityBroker.ts), per frame. The server reads them from env and hands them to
 * the browser in the definition it serves (`code.limits`, codePolicy.definitionForViewer); the
 * broker falls back to the same defaults when they are missing. 0 = unlimited, for each.
 *
 *   STUDIO_APP_CODE_CALL_MAX_IN_BYTES   one call from the code, as JSON (256 KiB)
 *   STUDIO_APP_CODE_CALL_MAX_OUT_BYTES  one answer to the code, as JSON (1 MiB); a larger one is
 *                                       the error too_large, never a cut answer
 *   STUDIO_APP_CODE_CALLS_PER_SECOND    calls per second from one frame (20)
 *   STUDIO_APP_CODE_CALLS_IN_FLIGHT     calls of one frame waiting for an answer at once (8)
 *   STUDIO_APP_CODE_QUERY_PAGE_ROWS     rows of one page a query answers (1000)
 */

import { envInt } from '../../utils/envNumber.mts';

export type CodeRuntimeLimits = { maxInBytes: number; maxOutBytes: number; callsPerSecond: number; callsInFlight: number; queryPageRows: number };

export function codeRuntimeLimits(): CodeRuntimeLimits {
    return {
        maxInBytes: envInt('STUDIO_APP_CODE_CALL_MAX_IN_BYTES', 256 * 1024, { min: 0 }),
        maxOutBytes: envInt('STUDIO_APP_CODE_CALL_MAX_OUT_BYTES', 1024 * 1024, { min: 0 }),
        callsPerSecond: envInt('STUDIO_APP_CODE_CALLS_PER_SECOND', 20, { min: 0 }),
        callsInFlight: envInt('STUDIO_APP_CODE_CALLS_IN_FLIGHT', 8, { min: 0 }),
        queryPageRows: envInt('STUDIO_APP_CODE_QUERY_PAGE_ROWS', 1000, { min: 0 }),
    };
}
