/**
 * The reach of a role on a screen, against the access contract (accessContract.mts): which buttons
 * the role sees, compared with the actions the contract says it may run. Pure; the screen test
 * (appTests/kinds/screen.mts) draws the screen as the persona and hands in the nodes it found.
 *
 *   lost   the contract of the version that is live lets the role run an action, a button of this
 *          screen started it there, and the screen as drawn now does not show that button to the
 *          role (a role that loses a button fails here); without a live version, the draft's own
 *          contract stands in for it
 *   dead   the screen shows the role a button for an action the contract of the draft does not let it run
 *
 * A button is any node that starts an action (nodeActionRefs); the owner is never checked.
 */

import { createRequire } from 'node:module';
import { walkNodes } from './defWalk.mts';
import type { Obj } from './defWalk.mts';

const nodeRequire = createRequire(import.meta.url);

export type ReachButton = { nodeId: string; actionId: string; label: string };
export type ScreenReachLine = { kind: 'lost' | 'dead'; nodeId: string; actionId: string; label: string; role: string };

/** The buttons of one screen: each node that starts an action, once per action it starts. */
export function buttonsOf(def: unknown, screenId: string): ReachButton[] {
    const { nodeActionRefs } = nodeRequire('../nodeActionRefs.mts') as typeof import('../nodeActionRefs.mts');
    const out: ReachButton[] = [];
    walkNodes(def, ({ screenId: at, node }) => {
        if (at !== screenId || typeof node.id !== 'string') return;
        const props = (node.props && typeof node.props === 'object' ? node.props : {}) as Obj;
        const label = typeof props.label === 'string' && props.label ? props.label : (typeof props.text === 'string' ? props.text : '');
        for (const ref of nodeActionRefs(node)) out.push({ nodeId: node.id, actionId: ref.actionId, label: ref.label ?? label });
    });
    return out;
}

/** The lines where what the role sees and what the contract lets it run disagree. */
export function screenReach(input: { buttons: readonly ReachButton[]; shownNodeIds: ReadonlySet<string>; allowedBefore: ReadonlySet<string>; allowedNow: ReadonlySet<string>; role: string }): ScreenReachLine[] {
    const out: ScreenReachLine[] = [];
    for (const b of input.buttons) {
        const shown = input.shownNodeIds.has(b.nodeId);
        if (!shown && input.allowedBefore.has(b.actionId)) out.push({ kind: 'lost', role: input.role, ...b });
        else if (shown && !input.allowedNow.has(b.actionId)) out.push({ kind: 'dead', role: input.role, ...b });
    }
    return out;
}
