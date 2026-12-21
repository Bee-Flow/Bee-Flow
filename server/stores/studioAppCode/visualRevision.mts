/**
 * An immutable build is a proposal until the normal definition save wins.
 * Applying it, undoing it and redoing it use the same transaction and app lock.
 * A concurrently edited file is never silently replaced by the canvas.
 */
import { makeCodeStore, treeHashOf, type Queryable } from './codeStore.mts';
import { intactProject, replaceFiles, type Revision } from './treeContent.mts';
import { syncCheckHistory } from './checkHistory.mts';
import { commitProposedTests, type ProposedTest } from './proposalTests.mts';

type Obj = Record<string, unknown>;
export type ProposalGuard = {
    modelVersion: number;
    cancelled: () => boolean;
    verifySource?: boolean;
    tests?: ProposedTest[];
    checked?: Map<string, number>;
};

/** Recheck the contract on the same connection that already locked the app. */
export async function currentProposal(db: Queryable, appId: string, proposal: ProposalGuard) {
    const { rows } = await db.query('SELECT data_model_version FROM studio_apps WHERE id = $1', [appId]);
    return !proposal.cancelled() && !!rows[0] && Number(rows[0].data_model_version ?? 0) === proposal.modelVersion;
}

const objectOf = (v: unknown): Obj => !!v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {};
const visual = (def: Obj) => Object.values(objectOf(def.codeComponents)).some(d => objectOf(d).visual === true);
const pin = (def: Obj) => objectOf(def.code);
const pinned = (def: Obj) => {
    const tree = pin(def).tree;
    return typeof tree === 'string' ? tree : null;
};

/** A source-only checkpoint predates a first build. Only the editor may open it. */
const sourceOnly = (restore: boolean, def: Obj) => restore && !pin(def).bundle && !visual(def);

/** A failed build can be restored to the editor for repairs, never to the live app. */
async function verifiedEntries(db: Queryable, appId: string, next: Obj, restore: boolean) {
    const tree = pinned(next);
    if (!tree) return visual(next) ? null : [];
    const { build, bundle } = pin(next);
    const store = makeCodeStore(db);
    if (!await store.treeTexts(appId, tree)) return null;
    if (typeof build !== 'string') return sourceOnly(restore, next) ? store.getTree(appId, tree) : null;
    const row = await store.getBuild(appId, build);
    if (!row || row.treeHash !== tree) return null;
    if (row.status === 'ok') {
        if (typeof bundle !== 'string' || row.artifacts.bundle !== bundle) return null;
        if (!await intactProject(store, appId, row, true)) return null;
    } else if (!restore || bundle) return null;
    return store.getTree(appId, tree);
}

type VisualRevision = Revision & { restore?: boolean; proposal?: boolean };
function needsSync(revision: VisualRevision, previous: Obj, next: Obj) {
    const base = pinned(previous), target = pinned(next);
    if (!visual(previous) && !visual(next) && !(revision.restore && (base || target))) return false;
    return revision.proposal || revision.restore || base !== target;
}

/** Called only after locking the owned app and checking its definition version. */
export async function syncVisualFiles(db: Queryable, revision: VisualRevision, previous: Obj, next: Obj): Promise<boolean> {
    if (!needsSync(revision, previous, next)) return true;
    const base = pinned(previous) ?? treeHashOf([]);
    const { appId, restore = false } = revision;
    await db.query('SELECT path FROM studio_app_code_files WHERE app_id = $1 ORDER BY path FOR UPDATE', [appId]);
    const store = makeCodeStore(db);
    const before = await store.listFiles(appId);
    const working = treeHashOf(before);
    if (revision.proposal && working !== base) return false;
    const entries = await verifiedEntries(db, appId, next, restore);
    if (!entries) return false;
    const wanted = treeHashOf(entries);
    if (working === wanted) return true;
    if (working !== base) return false;
    await replaceFiles(db, revision, before, entries);
    if (treeHashOf(await store.listFiles(appId)) !== wanted) throw new Error('The saved project changed during the update');
    return true;
}

type VisualDraftSave = Revision & {
    previous: Obj; definition: Obj; version: number; expectedVersion: number | null;
    proposal: ProposalGuard | null;
};

/** The design, its files and any new checks share one version. A false result
 * requires the caller to roll back the entire transaction. */
export async function syncVisualDraft(db: Queryable, save: VisualDraftSave) {
    const { appId, userId, origin, previous, definition, version, expectedVersion, proposal } = save;
    const revision = { appId, userId, origin, proposal: proposal?.verifySource };
    if (!await syncVisualFiles(db, revision, previous, definition)) return false;
    if (proposal && !await commitProposedTests(db, appId, proposal.tests, proposal.checked)) return false;
    await syncCheckHistory(db, {
        appId, previous, definition, version,
        proposed: proposal?.verifySource ? proposal.tests : undefined,
        ownerEdit: !proposal && origin === 'person' && expectedVersion === version,
    });
    return true;
}
