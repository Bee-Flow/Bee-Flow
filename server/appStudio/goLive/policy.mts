/**
 * The policy of the check before publication: `off`, `warn` or `block`.
 *
 *   off     no tests and no report unless asked. The static gate still holds: validation, a red
 *           or stale build, and an unconfirmed weakening of the access contract stop a
 *           publication until the owner acknowledges it once.
 *   warn    every check runs; red asks the owner for one acknowledgement.
 *   block   red stops the publication. Acknowledgements, changed expectations and "Publish
 *           anyway" need a second person (./gate.mts); the AI acting for X counts as X.
 *
 * Where it comes from, the strictest of three:
 *   - the default: off for an app only its owner opens, warn for a shared app, block for an app
 *     of a Solution stage;
 *   - the organisation's minimum, in configStore under `org_studio_golive_<orgId>`;
 *   - the app's own column `golive_policy`, which can only make it stricter.
 * A person may lower the app's own setting (it is audited); the AI never changes it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type Policy = 'off' | 'warn' | 'block';
export const POLICIES: readonly Policy[] = Object.freeze(['off', 'warn', 'block']);

const rank = (p: Policy): number => POLICIES.indexOf(p);

export function isPolicy(v: unknown): v is Policy {
    return typeof v === 'string' && (POLICIES as readonly string[]).includes(v);
}

/** The strictest of the given policies (unknown values count as nothing). */
export function strictest(...ps: unknown[]): Policy {
    return ps.filter(isPolicy).reduce<Policy>((a, b) => (rank(b) > rank(a) ? b : a), 'off');
}

export type Audience = { shared: boolean; managed: boolean };

/** The default for an app: block on a Solution stage, warn when others open it, off otherwise. */
export function defaultPolicy(a: Audience): Policy {
    if (a.managed) return 'block';
    return a.shared ? 'warn' : 'off';
}

export type EffectivePolicy = { policy: Policy; source: 'default' | 'organisation' | 'app'; defaultPolicy: Policy; orgMinimum: Policy | null; appPolicy: Policy | null };

/** The policy in force, and which of the three set it. */
export function effectivePolicy(audience: Audience, orgMinimum: unknown, appPolicy: unknown): EffectivePolicy {
    const def = defaultPolicy(audience);
    const org = isPolicy(orgMinimum) ? orgMinimum : null;
    const own = isPolicy(appPolicy) ? appPolicy : null;
    const policy = strictest(def, org, own);
    let source: EffectivePolicy['source'] = 'default';
    if (own && own === policy && rank(own) > rank(strictest(def, org))) source = 'app';
    else if (org && org === policy && rank(org) > rank(def)) source = 'organisation';
    return { policy, source, defaultPolicy: def, orgMinimum: org, appPolicy: own };
}

export type PolicyChange = { ok: true; lowered: boolean; from: Policy | null; to: Policy | null } | { ok: false; status: number; code: string; error: string };

/**
 * Whether `actor` may set the app's own policy to `next`. The AI may not change it at all; a
 * person may, and a lowering is reported so the caller audits it.
 */
export function checkAppPolicyChange(current: unknown, next: unknown, actor: 'person' | 'ai'): PolicyChange {
    if (actor !== 'person') {
        return { ok: false, status: 403, code: 'golive.policy_person_only', error: 'Only a person changes the check policy of an app, in the publish dialog.' };
    }
    if (next !== null && !isPolicy(next)) {
        return { ok: false, status: 400, code: 'golive.policy_unknown', error: `The policy is one of ${POLICIES.join(', ')}, or null for the default.` };
    }
    const from = isPolicy(current) ? current : null;
    const to = next as Policy | null;
    return { ok: true, lowered: rank(to ?? 'off') < rank(from ?? 'off'), from, to };
}

// ── The organisation's minimum ─────────────────────────────────────────────

export type ConfigPort = { getConfig(key: string): Promise<unknown>; setConfig(key: string, value: unknown): Promise<unknown> };

// Take the same per-key transaction lock as publication, including the first time a minimum is set.
const configStore = (): ConfigPort => {
    const config = nodeRequire('../../stores/configStore') as typeof import('../../stores/configStore.js');
    return { getConfig: config.getConfigFresh, setConfig: (key, value) => config.mutateConfig(key, () => value) };
};

// The prefix lives with the other per-organisation keys, so a deleted organisation takes its minimum along.
const { APP_GOLIVE_CONFIG_KEY_PREFIX: CONFIG_KEY_PREFIX } = nodeRequire('../../stores/lib/orgConfigKeyPrefixes') as { APP_GOLIVE_CONFIG_KEY_PREFIX: string };

export const orgKey = (orgId: string): string => `${CONFIG_KEY_PREFIX}${orgId}`;

/** The organisation's minimum, or null when it set none. */
export async function readOrgMinimum(orgId: string | null | undefined, config: ConfigPort = configStore()): Promise<Policy | null> {
    if (!orgId) return null;
    const stored = await config.getConfig(orgKey(orgId));
    const min = stored && typeof stored === 'object' ? (stored as Record<string, unknown>).minimum : null;
    return isPolicy(min) ? min : null;
}

export type SavedMinimum = { minimum: Policy | null; updatedAt: string; updatedBy: string; from: Policy | null; lowered: boolean };

/**
 * Stores the organisation's minimum (null: no minimum). Returns the minimum it replaced and
 * whether this is a lowering, so the caller audits it.
 */
export async function saveOrgMinimum(orgId: string, minimum: Policy | null, userId: string, config: ConfigPort = configStore()): Promise<SavedMinimum> {
    const from = await readOrgMinimum(orgId, config);
    const doc = { minimum, updatedAt: new Date().toISOString(), updatedBy: userId };
    await config.setConfig(orgKey(orgId), doc);
    return { ...doc, from, lowered: rank(minimum ?? 'off') < rank(from ?? 'off') };
}
