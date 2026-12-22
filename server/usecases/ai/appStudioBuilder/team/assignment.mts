/**
 * What a build agent of a team run was given, held against the app as it is: an agent that says
 * it is finished is finished only when every screen of its part exists and holds something.
 *
 *   assignmentGaps(agent, def, codeBefore)   the gaps in one agent's part: a screen that is missing
 *                                            or empty, and the code components its part should place
 *                                            and nobody placed
 *   planGaps(plan, def, codeBefore)          the same over every part of the plan, at the end of a run
 *   unplacedCode(def, codeBefore)            the code components made in this run that no screen holds
 *
 * A screen holds something when one of its sections holds a component. A code screen holds its one
 * code component by its shape (appStudio/code/codeScreen.mts), so it counts like any other screen.
 * A screen is found by the id the run gave it; when that id is gone, a screen with the same name
 * counts as the same screen.
 *
 * Pure: no database, no I/O.
 */

import type { PlannedAgent, PlannedScreen, TeamPlan } from './teamPlan.mts';

type Obj = Record<string, unknown>;

export interface ScreenGap {
    /** The planned screen's id, when the run made or named it. */
    screenId: string | null;
    name: string;
    gap: 'missing' | 'empty';
    /** The agent whose part the screen is in. */
    agentId: string;
}

export interface Gaps {
    screens: ScreenGap[];
    /** Code components the part should place that no screen holds. */
    code: string[];
}

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

function screenFor(def: unknown, planned: PlannedScreen): Obj | null {
    const screens = isObj(def) ? list(def.screens) : [];
    const byId = planned.id ? screens.find((s) => s.id === planned.id) : undefined;
    if (byId) return byId;
    const name = planned.name.trim().toLowerCase();
    return screens.find((s) => typeof s.name === 'string' && s.name.trim().toLowerCase() === name) ?? null;
}

const holdsComponent = (screen: Obj): boolean => list(screen.sections).some((section) => list(section.children).length > 0);

/** Reuse the completion check on the pending draft. Only the server-assigned
 * ids and the first usable parent are needed, never another part's contents. */
export function emptyTargets(def: unknown, assigned: string[]) {
    const screens = isObj(def) ? list(def.screens) : [];
    const targets = [];
    for (const screenId of assigned) {
        const screen = screens.find(s => s.id === screenId);
        if (!screen) targets.push({ screenId, missing: true });
        else if (!holdsComponent(screen)) {
            const parent = list(screen.sections).find(s => typeof s.id === 'string');
            targets.push({ screenId, parentId: parent?.id ?? null });
        }
    }
    return targets;
}

/** Every code component name placed anywhere on the screens of `value` (a screen or a definition). */
function placedCode(value: unknown): Set<string> {
    const out = new Set<string>();
    const seen = new Set<unknown>();
    const visit = (v: unknown): void => {
        if (v === null || typeof v !== 'object' || seen.has(v)) return;
        seen.add(v);
        if (Array.isArray(v)) { for (const x of v) visit(x); return; }
        const node = v as Obj;
        if (node.type === 'code_component' && isObj(node.props) && typeof node.props.component === 'string') out.add(node.props.component);
        for (const child of Object.values(node)) visit(child);
    };
    visit(value);
    return out;
}

/** The names of the code components the app declares. */
export function codeNames(def: unknown): string[] {
    return isObj(def) && isObj(def.codeComponents) ? Object.keys(def.codeComponents) : [];
}

/** The code components made in this run (not in `codeBefore`) that no screen of the app holds. */
export function unplacedCode(def: unknown, codeBefore: ReadonlySet<string>): string[] {
    const placed = placedCode(isObj(def) ? def.screens : undefined);
    return codeNames(def).filter((name) => !codeBefore.has(name) && !placed.has(name));
}

function screenGaps(agent: PlannedAgent, def: unknown): ScreenGap[] {
    const out: ScreenGap[] = [];
    for (const planned of agent.screens) {
        const screen = screenFor(def, planned);
        if (!screen) out.push({ screenId: planned.id ?? null, name: planned.name, gap: 'missing', agentId: agent.id });
        else if (!holdsComponent(screen)) out.push({ screenId: typeof screen.id === 'string' ? screen.id : planned.id ?? null, name: planned.name, gap: 'empty', agentId: agent.id });
    }
    return out;
}

/**
 * The gaps in one build agent's part. Its code gap: the part places a code component of the code
 * part, none of its screens holds one, and the app has a component of this run that no screen holds.
 */
export function assignmentGaps(agent: PlannedAgent, def: unknown, codeBefore: ReadonlySet<string>): Gaps {
    if (agent.kind !== 'build') return { screens: [], code: [] };
    const screens = screenGaps(agent, def);
    let code: string[] = [];
    if (agent.usesCode) {
        const own = agent.screens.map((s) => screenFor(def, s)).filter((s): s is Obj => s !== null);
        if (!own.some((s) => placedCode(s).size > 0)) code = unplacedCode(def, codeBefore);
    }
    return { screens, code };
}

export const hasGaps = (gaps: Gaps): boolean => gaps.screens.length > 0 || gaps.code.length > 0;

/** The gaps over every build part of the plan; the code gap when a part of the plan places code. */
export function planGaps(plan: TeamPlan | null, def: unknown, codeBefore: ReadonlySet<string>): Gaps {
    const builds = (plan?.agents ?? []).filter((a) => a.kind === 'build');
    return {
        screens: builds.flatMap((a) => screenGaps(a, def)),
        code: builds.some((a) => a.usesCode) ? unplacedCode(def, codeBefore) : [],
    };
}
