/**
 * Whether the warehouse (raw tables, sources with a load block, the data job queue's write and
 * preview lanes) is available to an organisation. Two locks, both must be open:
 *
 *   the switch     STUDIO_WH_ENABLED (featureSwitch.mts), OFF unless the operator turns it on,
 *                  and per organisation the setting "warehouse"
 *   the consent    data in the warehouse is readable by the server: it is outside the
 *                  zero-knowledge encryption. A zero-knowledge organisation has the warehouse
 *                  off until an administrator of the organisation accepts that declaration
 *                  (logged in the audit list). A managed organisation (or one without
 *                  encryption) sees the same declaration with the warehouse on.
 *
 * With either lock closed the worker claims nothing in the write and preview lanes, a load or a
 * new raw table is refused with the sentence below, and every table already loaded stays
 * readable. The go-live lane is outside both (dataJobs.mts).
 */

import { createRequire } from 'node:module';

import { defineSwitch, type SwitchState } from '../featureSwitch.mts';

const nodeRequire = createRequire(import.meta.url);

export const warehouseSwitch = defineSwitch({
    name: 'warehouse',
    env: 'STUDIO_WH_ENABLED',
    defaultOn: false,
    label: 'Loading data at scale (the data warehouse)',
});

/**
 * The declaration an administrator accepts; a new wording raises the version (and asks again).
 * 2: the same declaration in plain words (sources load the data, no "warehouse" or "raw tables").
 */
export const DECLARATION_VERSION = 2;
export const DECLARATION = 'Data that sources load into an app (the raw data and what is made from it) is stored so that the '
    + 'Bee Flow server can read it: it is not covered by the zero-knowledge encryption of this organisation. Load only data the '
    + 'organisation may keep that way.';

export const WAREHOUSE_OFF = 'warehouse_off';
export const WAREHOUSE_CONSENT_REQUIRED = 'warehouse_consent_required';

export type Availability =
    | { ok: true; tier: string; consent: ConsentRow | null }
    | { ok: false; code: typeof WAREHOUSE_OFF | typeof WAREHOUSE_CONSENT_REQUIRED; message: string; tier: string; consent: ConsentRow | null };

export type ConsentRow = { orgId: string; acceptedBy: string; acceptedAt: string | null; statementVersion: number };

export interface AvailabilityDeps {
    switchState(orgId: string | null): Promise<SwitchState>;
    /** The organisation's encryption tier: 'none', 'managed' or 'zk'. */
    tier(orgId: string | null): Promise<string>;
    consent(orgId: string): Promise<ConsentRow | null>;
}

type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
const dbRun = (): Run => (nodeRequire('../../db') as { run: Run }).run;
const ready = (): Promise<unknown> => (nodeRequire('../../stores/studioAppData/schema') as { initDB: () => Promise<unknown> }).initDB();

function consentOf(r: Record<string, unknown> | undefined): ConsentRow | null {
    if (!r) return null;
    const at = r.accepted_at instanceof Date ? r.accepted_at.toISOString() : (typeof r.accepted_at === 'string' ? r.accepted_at : null);
    return { orgId: String(r.org_id), acceptedBy: String(r.accepted_by), acceptedAt: at, statementVersion: Number(r.statement_version) || 0 };
}

export const realAvailabilityDeps: AvailabilityDeps = {
    switchState: (orgId) => warehouseSwitch.state(orgId),
    tier: async (orgId) => {
        if (!orgId) return 'none';
        const policy = await (nodeRequire('../../stores/encryptionPolicy') as { resolvePolicy: (id: string) => Promise<{ tier?: string }> }).resolvePolicy(orgId);
        return typeof policy?.tier === 'string' ? policy.tier : 'none';
    },
    consent: async (orgId) => {
        await ready();
        const { rows } = await dbRun()('SELECT * FROM studio_org_wh_consent WHERE org_id = $1', [orgId]);
        return consentOf(rows[0]);
    },
};

/** Whether the warehouse is available to the organisation, and the sentence when it is not. */
export async function warehouseAvailability(orgId: string | null, deps: AvailabilityDeps = realAvailabilityDeps): Promise<Availability> {
    const state = await deps.switchState(orgId);
    const tier = await deps.tier(orgId);
    const consent = orgId ? await deps.consent(orgId) : null;
    if (!state.on) return { ok: false, code: WAREHOUSE_OFF, message: warehouseSwitch.offSentence(state), tier, consent };
    const accepted = consent !== null && consent.statementVersion >= DECLARATION_VERSION;
    if (tier === 'zk' && !accepted) {
        return {
            ok: false, code: WAREHOUSE_CONSENT_REQUIRED, tier, consent,
            message: 'This organisation uses zero-knowledge encryption, and the server can read the data that sources load. '
                + 'An administrator of the organisation turns loading on by accepting the declaration.',
        };
    }
    return { ok: true, tier, consent };
}

/** An administrator accepts the declaration for the organisation (the caller checks the role and writes the audit). */
export async function acceptDeclaration(orgId: string, userId: string): Promise<ConsentRow | null> {
    await ready();
    const { rows } = await dbRun()(
        `INSERT INTO studio_org_wh_consent (org_id, accepted_by, statement_version) VALUES ($1, $2, $3)
         ON CONFLICT (org_id) DO UPDATE SET accepted_by = EXCLUDED.accepted_by, accepted_at = NOW(), statement_version = EXCLUDED.statement_version
         RETURNING *`,
        [orgId, userId, DECLARATION_VERSION],
    );
    return consentOf(rows[0]);
}
