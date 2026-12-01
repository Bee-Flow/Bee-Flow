/**
 * The bell notice of a Cowork run that failed (core/aiTaskRunner.js failRun, ./planRunFollowUp.mts): what happened as
 * the sentence the run's history shows (./runWords.mts), in the owner's language. Never the error itself: that stays
 * on the run, under "Technical details".
 */

import { createRequire } from 'node:module';
import { planWordsOf, runWordsOf, sentenceIn, type WordedRun } from './runWords.mts';

const nodeRequire = createRequire(import.meta.url);
const { translate } = nodeRequire('../../i18n/translate.js') as typeof import('../../i18n/translate.js');

interface Task { id?: string; userId: string; title?: string | null }
interface Close { runId?: string | null; outcome?: { kind: string; stepId?: unknown; sourceStepId?: unknown; errorClass?: unknown } | null }

export interface NoticeDeps {
    localeOf?: (userId: string) => Promise<string | null>;
    /** The steps the run followed, for their titles. */
    definitionOf?: (task: Task, runId: string) => Promise<unknown>;
}

/** The language a person reads Bee Flow in; English when it is not known. */
export async function localeOfUser(userId: string): Promise<string> {
    const users = nodeRequire('../../stores/userStore.js') as { getUser: (id: string) => Promise<{ preferredLocale?: string | null } | null> };
    const user = await users.getUser(userId).catch(() => null);
    return user?.preferredLocale || 'en';
}

async function definitionOfRun(task: Task, runId: string): Promise<unknown> {
    const store = nodeRequire('../../stores/coworkStore.js') as { getPlanRun: (id: string, runId: string) => Promise<{ plan: { definition: unknown } } | null> };
    return (await store.getPlanRun(String(task.id), runId))?.plan.definition ?? null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The run as the words read it, from what it fails with. */
function wordedRun(error: string, close: Close | null | undefined): WordedRun {
    const o = close?.outcome ?? null;
    const at = o && { stepId: str(o.stepId), sourceStepId: str(o.sourceStepId) };
    return {
        status: error.startsWith('needs_reauth') ? 'needs_reauth' : 'error', error,
        outcome: o && at ? { kind: o.kind, ...at } : null,
        ...(o?.kind === 'step_failed' && at?.stepId ? { failure: { stepId: at.stepId, errorClass: str(o.errorClass), sourceStepId: at.sourceStepId } } : {}),
    };
}

/** The title and the text of the notice. */
export async function failureNotice(task: Task, err: { message?: string }, close?: Close | null, deps: NoticeDeps = {}): Promise<{ title: string; message: string }> {
    const locale = await (deps.localeOf ?? localeOfUser)(task.userId) ?? 'en';
    const run = wordedRun(err.message ?? '', close);
    const runId = close?.runId ?? null;
    const definition = run.failure && task.id && runId ? await (deps.definitionOf ?? definitionOfRun)(task, runId).catch(() => null) : null;
    const words = runWordsOf(run, definition ? planWordsOf(definition) : null);
    const vars = { title: task.title ?? '' };
    return {
        title: await translate(locale, 'cowork_flow.notice.failed', vars),
        message: words ? await sentenceIn(locale, words) : await translate(locale, 'cowork_flow.run.other', vars),
    };
}
