/**
 * Publication already holds studio_apps FOR UPDATE. It is the first lock of a
 * draft or model save, and the parent of the test, fixture, baseline and report
 * rows. This excludes new children while the existing inputs are read FOR SHARE.
 * All reads use the caller's connection, including code, libraries and policies.
 */
import { mapAppRow } from './rowMappers.js';
import { makeGoLiveReportStore, type GoLiveReportStore, type Queryable } from './goLiveReports.mts';
import { makeTestFixtureStore } from './testFixtures.mts';
import { makeBaselineStore } from './testBaselines.mts';
import { makeCodeStore, treeHashOf } from '../studioAppCode/codeStore.mts';
import { makeOrgLibraryStore } from '../studioAppCode/orgLibraries.mts';
import { envInt } from '../../utils/envNumber.mts';
import { isMemberOfOrg, membershipFor, parseGroupIds } from '../../auth/orgMembership.js';
import { hashDefinition } from '../../utils/definitionHash.mts';

type Obj = Record<string, unknown>;
export type Publication = {
    appId: string; ownerId: string; definition: unknown; version: number;
    sharedGroups?: string[]; organizationId?: string | null;
};

export type ReleaseGuard = {
    keys: string[];
    verify: (write: Publication, current: LockedRelease) => Promise<boolean>;
    stamp: (store: GoLiveReportStore, snapshotId: string) => Promise<void>;
};
export type ApprovalDecision = { id: string; decidedBy: string; contextHash: string };
type Audience = { organizationId: string | null; sharedGroups: string[] };
type Owner = { id: string; userId: string; organizationId?: string | null };

function parsed(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value) as unknown; } catch { return value; }
}

async function currentConfig(tx: Queryable, keys: string[]): Promise<Obj> {
    if (!keys.length) return {};
    // The counterpart of configStore.mutateConfig also protects a key that has no row yet.
    for (const key of keys) await tx.query('SELECT pg_advisory_xact_lock_shared(hashtext($1))', [key]);
    const { rows } = await tx.query('SELECT key, value FROM config WHERE key = ANY($1::text[]) FOR SHARE', [keys]);
    return Object.fromEntries(rows.map(row => [String(row.key), parsed(row.value)]));
}

async function currentTree(read: Queryable, appId: string) {
    const { rows } = await read.query('SELECT path, sha256 FROM studio_app_code_files WHERE app_id = $1 ORDER BY path', [appId]);
    return treeHashOf(rows.map(row => ({ path: String(row.path), sha256: String(row.sha256) })));
}

type LockedRelease = Awaited<ReturnType<typeof readLockedRelease>>;
export type LockedRuntime = Awaited<ReturnType<typeof readLockedRuntime>>;

/** Only decisions actually used by the gate need a lock. The reviewer must still build this app. */
async function decisionsCurrent(read: Queryable, app: Owner, scope: Audience, decisions: ApprovalDecision[], reviewers: string[]) {
    if (!decisions.length) return true;
    const approvals = await read.query(
        `SELECT id, decided_by, context FROM automation_approvals
          WHERE studio_app_id = $1 AND owner_id = $2 AND organization_id IS NOT DISTINCT FROM $3
            AND source = 'app_golive' AND status = 'approved' AND is_test IS NOT TRUE
            AND step_id = 'app.golive' AND decided_by IS DISTINCT FROM requested_by
            AND id = ANY($4::text[]) ORDER BY id`,
        [app.id, app.userId, scope.organizationId, decisions.map(a => a.id)],
    );
    const byId = new Map(approvals.rows.map(row => [row.id, row]));
    for (const decision of decisions) {
        const row = byId.get(decision.id);
        if (row?.decided_by !== decision.decidedBy || hashDefinition(parsed(row.context)) !== decision.contextHash) return false;
    }
    const builders = await read.query(
        'SELECT user_id FROM studio_app_builders WHERE app_id = $1 AND removed_at IS NULL AND user_id = ANY($2::text[]) ORDER BY user_id',
        [app.id, reviewers],
    );
    return builders.rows.length === reviewers.length;
}

/** Recheck the proposed groups and a first publication's owner while the app is locked.
 * The membership writers lock users before groups. Both lists are ordered and limited to
 * the people involved in this decision and their groups. No locks on unrelated audiences. */
async function audienceCurrent(read: Queryable, app: Owner, scope: Audience, decisions: ApprovalDecision[]) {
    const { organizationId, sharedGroups } = scope;
    const reviewers = [...new Set(decisions.map(a => a.decidedBy))];
    if (!await decisionsCurrent(read, app, scope, decisions, reviewers)) return false;
    const people = app.organizationId ? reviewers : [...reviewers, app.userId];
    const users = people.length ? (await read.query(
        `SELECT id, "organizationId", groups FROM users WHERE id = ANY($1::text[])
          AND COALESCE(status, 'active') IN ('', 'active') ORDER BY id`, [people],
    )).rows : [];
    if (users.length !== people.length) return false;
    const ids = [...new Set([...sharedGroups, ...users.flatMap(u => parseGroupIds(u))])];
    const groups = ids.length ? (await read.query(
        'SELECT id, "organizationId" FROM groups WHERE id = ANY($1::text[]) ORDER BY id', [ids],
    )).rows : [];
    const available = new Set(groups.filter(g => g.organizationId === organizationId).map(g => g.id));
    if (!sharedGroups.every(id => available.has(id))) return false;
    return users.every(user => {
        if (user.id === app.userId && !sharedGroups.length) return membershipFor(user, groups)[0]?.orgId === organizationId;
        return isMemberOfOrg(user, groups, organizationId);
    });
}

/** Reusing an older publication checks its retained bytes on today's model, never the draft's tests. */
export async function readLockedRuntime(tx: Queryable, appId: string, ownerId: string, keys: string[]) {
    const { rows } = await tx.query(
        `SELECT id, user_id, definition, definition_version, organization_id, shared_groups, project_id,
                is_published, published_version, published_definition, golive_policy, golive_preexisting, golive_baseline_at
           FROM studio_apps WHERE id = $1 AND user_id = $2`, [appId, ownerId],
    );
    const row = rows[0];
    const meta = await tx.query('SELECT model FROM studio_app_data_meta WHERE app_id = $1 AND owner_user_id = $2', [appId, ownerId]);
    const config = await currentConfig(tx, keys);
    // These are SELECT-only adapters over the regular scoped readers.
    const read: Queryable = { query: (sql, params) => tx.query(`${sql} FOR SHARE`, params) };
    const app = mapAppRow(row);
    return {
        app, model: parsed(meta.rows[0]?.model) ?? {}, config,
        audienceCurrent: (scope: Audience, decisions: ApprovalDecision[]) => audienceCurrent(read, app, scope, decisions),
        appPolicy: row.golive_policy, exempt: !!row.golive_preexisting && !row.golive_baseline_at,
        read, code: makeCodeStore(read), libraries: makeOrgLibraryStore(read),
    };
}

async function readLockedRelease(tx: Queryable, write: Publication, keys: string[]) {
    const { appId, ownerId } = write;
    const { read, ...runtime } = await readLockedRuntime(tx, appId, ownerId, keys);
    const reports = publicationReports(tx);
    const previous = runtime.app.publishedDefinition ? await reports.lastPublication(appId) : null;
    const tests = await read.query('SELECT id, revision FROM studio_app_tests WHERE app_id = $1 AND undone_at IS NULL ORDER BY id', [appId]);
    const fixtures = await makeTestFixtureStore(read).listFixtures(appId);
    const baselines = await makeBaselineStore(read).listBaselines(appId);
    return {
        ...runtime, tree: () => currentTree(read, appId),
        tests: tests.rows.map(t => ({ id: String(t.id), revision: Number(t.revision) })),
        previousId: previous?.id ?? null, fixtures, baselines, reports,
    };
}

export function publicationReports(tx: Queryable) {
    return makeGoLiveReportStore(tx, { keepDays: () => envInt('STUDIO_APP_GOLIVE_REPORT_DAYS', 365, { min: 0 }) });
}

export async function checkPublication(tx: Queryable, write: Publication, guard: ReleaseGuard): Promise<boolean> {
    return guard.verify(write, await readLockedRelease(tx, write, guard.keys));
}
