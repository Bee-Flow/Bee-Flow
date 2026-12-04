/**
 * WHEN each thing an AI draft added should appear on the App Studio canvas —
 * the pure half of the film. A draft lands several components at once; the
 * automation builder deals its cards ~1.2 s apart (shared/builder/revealSchedule)
 * and this does the same for cells: ids in render order (draftDiff already
 * walks screens → sections → children), re-ordered by the server's own
 * `added` list when the tool_call carried one (the story the model told),
 * with a delay per id.
 *
 * Screens are listed separately: a new screen is a chapter break (its tab
 * pill rings), not a card in the grid. Sections and actions are in a draft's
 * additions too but have no cell on the canvas; giving them a slot would burn
 * 1.2 s in which nothing appears, so they take none.
 *
 * Under reduced motion the plan still names the ids (the cells must appear)
 * but carries no delays and `animate:false` — the caller then dispatches with
 * no delays so nothing waits.
 */

import type { AppDefinition } from '../inspector/appDefinition';
import { orderAdded, revealSchedule, REVEAL_BUDGET_MS, REVEAL_STAGGER_MS } from '@/components/shared/builder/revealSchedule';

interface RevealInputs {
    diff?: { addedIds?: Set<string> } | null;
    definition?: AppDefinition | null;
    hintIds?: string[];
    reducedMotion?: boolean;
}

export interface RevealPlan {
    ids: string[];
    screens: string[];
    delays: Map<string, number>;
    animate: boolean;
}

/** Ids of a definition that are drawn without a canvas cell of their own: sections and actions. */
function noCellIds(definition: AppDefinition | null | undefined): Set<string> {
    const out = new Set<string>(Object.keys((definition && definition.actions) || {}));
    for (const screen of (definition && Array.isArray(definition.screens) ? definition.screens : [])) {
        for (const section of (screen && Array.isArray(screen.sections) ? screen.sections : [])) {
            if (section && typeof section.id === 'string') out.add(section.id);
        }
    }
    return out;
}

export function planReveal({ diff, definition, hintIds = [], reducedMotion = false }: RevealInputs = {}): RevealPlan {
    const added = diff && diff.addedIds instanceof Set ? [...diff.addedIds] : [];
    if (!added.length) return { ids: [], screens: [], delays: new Map(), animate: false };
    const screenIds = new Set((definition && Array.isArray(definition.screens) ? definition.screens : []).map((s) => s && s.id).filter(Boolean));
    const screens = added.filter((id) => screenIds.has(id));
    const cellless = noCellIds(definition);
    const cells = orderAdded(added.filter((id) => !screenIds.has(id) && !cellless.has(id)), Array.isArray(hintIds) ? hintIds : []);
    if (reducedMotion) return { ids: cells, screens, delays: new Map(), animate: false };
    const schedule = revealSchedule(cells);
    const delays = new Map<string, number>();
    for (const [id, { delayMs }] of schedule) delays.set(id, delayMs);
    return { ids: cells, screens, delays, animate: true };
}

/** Milliseconds until the LAST card of a plan has appeared (its delay + the 1.2 s pulse). */
export function revealEndsAfterMs(plan: RevealPlan | null | undefined, pulseMs = 1200): number {
    if (!plan || !(plan.delays instanceof Map) || !plan.ids.length) return 0;
    let max = 0;
    for (const id of plan.ids) max = Math.max(max, plan.delays.get(id) || 0);
    return max + pulseMs;
}

/**
 * Queue a plan behind what an earlier draft's plan still has to deal. Every
 * plan's delays start at 0, so a draft arriving mid-burst would play at the
 * same time as the tail of the one before; its delays are shifted to start one
 * cadence step after the previous plan's last card departs. The shift is capped
 * at one burst budget, so a long backlog never leaves the film far behind the
 * build (past the cap the tail overlaps rather than lags). A plan without
 * delays (reduced motion) or a previous one that has finished is returned as is.
 */
export function queueBehind(plan: RevealPlan, previous: { plan: { ids: string[]; animate?: boolean; delays?: Map<string, number> }; at: number } | null | undefined, now = Date.now()): RevealPlan {
    const earlier = previous && previous.plan;
    if (!plan.animate || !previous || !earlier || !earlier.animate || !earlier.delays || !earlier.ids.length) return plan;
    let lastDeparture = 0;
    for (const id of earlier.ids) lastDeparture = Math.max(lastDeparture, earlier.delays.get(id) || 0);
    const shift = Math.min(REVEAL_BUDGET_MS, Math.round(previous.at + lastDeparture + REVEAL_STAGGER_MS - now));
    if (shift <= 0) return plan;
    const delays = new Map<string, number>();
    for (const [id, delayMs] of plan.delays) delays.set(id, delayMs + shift);
    return { ...plan, delays };
}
