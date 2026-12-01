/**
 * How a notification step of a plan run announces itself in the bell: as a result of the Cowork item, with the way to
 * it. The engine (core/automationRunner/execNotification.js) only knows the automation the plan is made from, which its
 * owner has never seen; a journey that continued after a pause is found by its first run.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

interface RunRef { runId?: string | null; rootRunId?: string | null }
interface Deps { getPlanOfAutomationRun: (automationRunId: string) => Promise<{ scheduleId?: string } | null> }

export interface BellNotice { category: 'cowork'; taskId: string; link: string }

const defaults = (): Deps => nodeRequire('../../stores/coworkStore.js') as Deps;

/** The notice's category, item and link; null for a run no Cowork item started. */
export async function planRunNotice(run: RunRef, deps: Deps = defaults()): Promise<BellNotice | null> {
    const journey = run.rootRunId || run.runId;
    const item = journey ? (await deps.getPlanOfAutomationRun(journey))?.scheduleId : null;
    return item ? { category: 'cowork', taskId: item, link: `/app/cowork/${encodeURIComponent(item)}` } : null;
}
