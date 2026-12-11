/**
 * The Investigate mode of an App Studio AI step: an ai_generate step whose modelTier is `swarm` (shown as
 * "Investigate") does not call one model, it runs the research engine of direct chat: a plan, several researchers
 * at once with the step's own tools, a gap check, then the answer with its sources.
 *
 * That engine lives in the application layer (usecases/ai/directChat/research), which a feature may not require
 * (server/layering.test.js). So the step reaches it through this port: boot/lateBoundPorts.js registers the App
 * Studio host of the engine (usecases/ai/appStudioInvestigate/appInvestigate.mts) here, and aiSteps.js calls it
 * with what only the step knows: how to read its material (documents, knowledge bases, live rows, tools) and how to
 * turn an answer into its result.
 *
 * The internal tier key stays `swarm` everywhere (definitions, tier maps, the beta and licence feature).
 */

import { pickModelTier } from './modelTierChoice.mts';

/** The tier key of Investigate. */
export const INVESTIGATE_TIER = 'swarm';

type Obj = Record<string, unknown>;

/** What a model looks like to the step's material and answer (the fields of aiRuntime.resolveOwnerModel the step reads). */
export interface StepModel {
    modelId: string;
    tierName: string;
    supportsVision: boolean;
    supportsNativeDocuments: boolean;
    options: Obj;
    /** The time-out of one call of this model, in place of STUDIO_AI_CALL_TIMEOUT_MS (aiRuntime.js). */
    callTimeoutMs?: number;
    /** Ends a call of this model early (aiRuntime.js). */
    signal?: AbortSignal;
    /** Ledger columns every call of this model carries (aiRuntimeUsage.js). */
    usageExtra?: Obj;
}

/** A closed-over tool of an AI step (aiStepTools.js). */
export interface StepTool { def: Obj; execute: (args?: Obj) => Promise<unknown>; readOnly?: boolean }

/** The material of an ai_generate step, read once (aiSteps.js generateInput). */
export interface GenerateInput {
    system: string;
    user: string | Obj[];
    tools: StepTool[];
    /** The prompt lines that name the tools (their columns, their rules), part of `system`. */
    toolLines: string;
    /** The step was handed files that were read into `user`. */
    hasFiles: boolean;
}

/** A step result as the dispatcher returns it ({ ok, result, notes, ... } or a failure). */
export type StepResult = Obj & { ok: boolean };

/** What the step lends the engine. */
export interface InvestigateIo {
    /** The prompt as the step wrote it, placeholders filled in. */
    prompt: string;
    /** The step's material for a model (its documents are read the way this model can take them). */
    prepare(model: StepModel): Promise<GenerateInput>;
    /**
     * The step's answer and result, as a plain ai_generate step writes them, on `model`: with `systemAppend` after
     * the step's system text, the tools given (none for the writer of an investigation), and `resultExtra` beside
     * the text of a text result.
     */
    answer(input: GenerateInput, model: StepModel, extra: { systemAppend: string; tools: StepTool[]; resultExtra: Obj; notes: string[] }): Promise<StepResult>;
}

/** How the host of the call runs a long step: `defer` answers at once with a job to follow (the browser's /step). */
export type InvestigateMode = 'await' | 'defer' | 'refuse';

export interface InvestigateRequest {
    app: { id: string; userId: string; organizationId?: string | null; name?: string };
    step: Obj;
    ctx: Obj;
    /** Absent for a step kind that cannot investigate (ai_extract): the host refuses it with a reason. */
    io: InvestigateIo | null;
}

export type AppInvestigator = (request: InvestigateRequest) => Promise<StepResult>;

let investigator: AppInvestigator | null = null;

/** boot/lateBoundPorts.js (and a test) registers the engine's App Studio host. */
export function setAppInvestigator(fn: AppInvestigator | null): void {
    investigator = fn;
}

/** The registered host; a server without one fails the step with a plain reason. */
export function appInvestigator(): AppInvestigator {
    if (investigator) return investigator;
    return async () => ({ ok: false, error: 'Investigate is not available on this server.', code: 'research_unavailable', retryable: false });
}

/** The step asks for Investigate: its modelTier names `swarm`, as written or worked out by its formula. */
export function wantsInvestigate(raw: unknown, resolve: (binding: unknown) => unknown): boolean {
    return pickModelTier(raw, resolve).tier === INVESTIGATE_TIER;
}

/** How a call of the step runs an investigation (ctx.investigate); a caller without a browser waits for it. */
export function investigateMode(ctx: { investigate?: unknown }): InvestigateMode {
    return ctx.investigate === 'defer' || ctx.investigate === 'refuse' ? ctx.investigate : 'await';
}
