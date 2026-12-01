/**
 * Why a Cowork run ended without doing its work, as a code (kept on the run, cowork_runs.outcome_json `kind`): what a
 * person reads is worded from it (usecases/coworkRunWords.mts), never from an error's text.
 *
 *   stopped        its owner pressed Stop                               }  no failure: nothing went wrong, and nobody is
 *   rejected       its owner decided that the message is not sent       }  alarmed about their own choice
 *   deadline       it took longer than a run may take
 *   budget         the AI budget of the item or the organisation is used up
 *   policy         the organisation does not let Cowork run
 *   plan_refused   the approved steps may not run as they are any more
 *   interrupted    the server it ran on stopped
 *   ai_unavailable no provider serves its model, or the provider refuses the key: waiting does not help
 */

/** A run ended by its owner's own choice. */
export const NEUTRAL_ENDS: ReadonlySet<string> = new Set(['stopped', 'rejected']);
/** The status of a run (and of its item) that its owner ended. */
export const STOPPED_STATUS = 'stopped';

export type RunCode = 'stopped' | 'rejected' | 'deadline' | 'budget' | 'policy' | 'plan_refused' | 'interrupted' | 'ai_unavailable';
const CODES: ReadonlySet<string> = new Set(['stopped', 'rejected', 'deadline', 'budget', 'policy', 'plan_refused', 'interrupted', 'ai_unavailable']);

/** A run that ended for a reason with a code. */
export class RunCodeError extends Error {
    readonly runCode: RunCode;

    constructor(runCode: RunCode, message: string) {
        super(message);
        this.name = 'RunCodeError';
        this.runCode = runCode;
    }
}

/** The code an error carries; null for any other error. */
export function runCodeOf(err: unknown): RunCode | null {
    const code = err && typeof err === 'object' ? (err as { runCode?: unknown }).runCode : null;
    return typeof code === 'string' && CODES.has(code) ? code as RunCode : null;
}

/** The code a stored outcome kind is (cowork_runs.outcome_json); null for any other outcome. */
export const runCodeIn = (kind: unknown): RunCode | null => (typeof kind === 'string' && CODES.has(kind) ? kind as RunCode : null);
