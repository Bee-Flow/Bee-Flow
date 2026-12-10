/**
 * May background work (nobody signed in) touch the data of this scope? The one question every unattended runner asks
 * before it reads or writes: Studio triggers (schedules, record triggers, webhooks), mailbox syncs and their hooks,
 * automations on a personal datatable.
 *
 * On every tier but zero-knowledge the server keeps access, so the answer is yes without a key being opened. On
 * zero-knowledge the scope's escrow decides ("allow automations", security/scopeMembership.mts): off, the answer is
 * the ScopeAutomationsOff refusal ("Automations are off for ..."), and the caller stops before anything happens.
 *
 * By default the question is asked as background work even inside a request: an unattended run acts as the owner,
 * not as whoever's request happened to set it off. `memberMayAsk` lets the signed-in member of the current request
 * count instead (a run the owner started by hand).
 */

import { createRequire } from 'node:module';
import type { ScopeRef } from './scopeKeys.mts';
import { AUTOMATIONS_OFF, type ScopeAutomationsOff } from './scopeKeyRing.mts';
import { assertScopeReachable } from './scopeMembership.mts';
import { runWithoutScopeSession } from './scopeSession.mts';

const nodeRequire = createRequire(import.meta.url);

/** Null when background work may go on; the refusal (not thrown) when automations are off for this scope. */
export async function automationsOffFor(scope: ScopeRef & { orgId: string | null }, { memberMayAsk = false }: { memberMayAsk?: boolean } = {}): Promise<ScopeAutomationsOff | null> {
    const { resolvePolicy } = nodeRequire('../stores/encryptionPolicy.js') as { resolvePolicy: (o: string | null) => Promise<{ tier: string }> };
    if ((await resolvePolicy(scope.orgId)).tier !== 'zk') return null;
    try {
        await (memberMayAsk ? assertScopeReachable(scope) : runWithoutScopeSession(() => assertScopeReachable(scope)));
        return null;
    } catch (err) {
        if ((err as { code?: unknown } | null)?.code === AUTOMATIONS_OFF) return err as ScopeAutomationsOff;
        throw err;
    }
}
