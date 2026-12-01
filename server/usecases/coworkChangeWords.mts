/**
 * A change its owner asks for (./coworkChange.mts), in words: why it could not be worked out, the line it adds to the
 * item's instructions, and what those say once it is approved.
 */

import { createRequire } from 'node:module';
import { AI_UNAVAILABLE_TEXT, isAiUnavailable } from '../core/cowork/aiUnavailable.mts';
import { briefHashOf, madeFromOther, type BriefItem } from '../core/cowork/plan/planBrief.mts';
import { planViewOf } from '../core/cowork/plan/planView.mts';
import type { ParameterEdit } from '../core/cowork/plan/planParameters.mts';
import type { Definition, ToolLookups } from '../core/cowork/plan/planTypes.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

/** Why a change its owner asked for could not be worked out, in words: a refusal meant for them, the AI, or anything else. */
export function notWorkedOut(e: unknown): Error {
    const { status, code, message } = (e && typeof e === 'object' ? e : {}) as { status?: unknown; code?: unknown; message?: unknown };
    if (typeof status === 'number' && typeof code === 'string' && typeof message === 'string' && (status < 500 || code === 'cowork_amend_timeout')) return e as Error;
    if (isAiUnavailable(e)) return new HttpError(503, 'ai_unavailable', AI_UNAVAILABLE_TEXT);
    return new HttpError(422, 'cowork_change_failed', 'Bee could not work out this change. Say it in other words, or try again.');
}

/** Some steps of the plan that was looked at. */
interface StepSelection { stepIds: string[]; fingerprint: string }

/** What the owner asks to change: an instruction (about some steps), steps to leave out, or one value of a step. */
export interface ChangeEdit { instruction?: string; scope?: StepSelection; remove?: StepSelection; parameter?: ParameterEdit }

/** The change as a line of the item's instructions: the instruction itself, or what was left out or filled in. */
export async function additionOf(item: { userId: string }, approved: { definition: unknown } | null, edit: ChangeEdit, deps: { say?: (userId: string, key: string, vars: Record<string, string>) => Promise<string>; lookups: ToolLookups }): Promise<string | null> {
    const say = deps.say;
    if (!say || !approved) return edit.instruction ?? null;
    const titles = new Map(planViewOf(approved.definition as Definition, deps.lookups).steps.map((s) => [s.id, s.title]));
    const named = (ids: readonly string[]) => ids.map((id) => titles.get(id)).filter((t): t is string => !!t).join(', ');
    if (edit.remove) return say(item.userId, 'cowork_flow.brief.without_steps', { steps: named(edit.remove.stepIds) });
    if (edit.parameter) return say(item.userId, 'cowork_flow.brief.use_value', { step: titles.get(edit.parameter.stepId) ?? '', value: edit.parameter.value });
    const about = edit.scope ? await say(item.userId, 'cowork_flow.brief.about_steps', { steps: named(edit.scope.stepIds) }) : '';
    return [about, edit.instruction ?? ''].filter(Boolean).join('\n');
}

/**
 * The instructions once a change its owner asked for is approved: the change is added to them, so what they read under
 * What is what the item does, and the steps are made from it. Instructions that changed since the steps were made stay
 * newer than them. Any other proposal changes no instructions.
 */
export function instructionsWith(item: BriefItem & { planBriefHash?: string | null }, p: { ownerBrief?: string | null }): { brief?: string; briefHash?: string | null } {
    if (!p.ownerBrief) return {};
    const brief = [(item.prompt ?? '').trim(), p.ownerBrief].filter(Boolean).join('\n\n');
    const older = madeFromOther(item, item.planBriefHash);
    return { brief, briefHash: older ? item.planBriefHash ?? null : briefHashOf({ ...item, prompt: brief }) };
}

