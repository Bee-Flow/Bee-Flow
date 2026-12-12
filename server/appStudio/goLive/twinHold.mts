/**
 * The hold of one round of tests on an app's test twin (./twin.mts). A round claims the twin
 * under a token of its own and renews the claim while it runs, so a round longer than the hold
 * (STUDIO_APP_GOLIVE_BUDGET_MS 0 = unlimited, an infra retry) keeps it: another round is told the
 * copy is busy, and never empties or seeds it again under the running one. A round whose process
 * died stops renewing, and the claim lapses after the hold. A round that finds its claim gone (the
 * twin was dropped, the claim lapsed while the database was away) knows it, and stops.
 */

import { randomUUID } from 'node:crypto';
import type { TestFixtureStore } from '../../stores/studioApp/testFixtures.mts';

/** How long a claim lasts without being renewed: a crashed round frees the twin after this. */
export const HOLD_MS = 20 * 60_000;

export type Hold = {
    readonly holder: string;
    /** True once a renewal found the claim gone. */
    lost(): boolean;
    /** Claim the twin again under this hold's token (after it was made anew); false when another holds it. */
    reclaim(): Promise<boolean>;
    release(): Promise<void>;
};

type HoldStore = Pick<TestFixtureStore, 'claimTwin' | 'renewTwin' | 'releaseTwin'>;

/** Claim the app's twin for a round and keep the claim alive; null when another round holds it. */
export async function takeHold(store: HoldStore, appId: string, ms = HOLD_MS): Promise<Hold | null> {
    const holder = randomUUID();
    if (!(await store.claimTwin(appId, ms, holder))) return null;
    let gone = false;
    const timer = setInterval(() => {
        store.renewTwin(appId, ms, holder).then((ok) => { if (!ok) gone = true; }, () => {});
    }, Math.max(10, Math.floor(ms / 4)));
    timer.unref?.();
    return {
        holder,
        lost: () => gone,
        reclaim: () => store.claimTwin(appId, ms, holder),
        async release() {
            clearInterval(timer);
            await store.releaseTwin(appId, holder).catch(() => {});
        },
    };
}
