/** A delayed decision on an app's own, protected rows is a fresh, scoped
 * compare-and-set. The parent stamp advances on every contributing edit.
 * An approval snapshot is built by the server, never from hook input. */
import { createRequire } from 'node:module';
import { stamp } from '../../stores/lib/businessRules/review.mts';
import { settingsOf } from '../../stores/lib/businessRules/schema.mts';
import { migrationPolicy } from '../../stores/lib/businessRules/lifecycle.mts';
import { resolveDecisionViewer } from '../backgroundRunIdentity.mts';
import { withViewerAttributes } from '../viewerAttributes.mts';

type App = { id: string; userId: string };
type Person = { id: string; role: string };
type Hook = { reviewedUpdatedAt?: string; reviewedRuleVersion?: number };
type Table = { id?: string; source?: unknown };
type Subject = { app: App; model: unknown; table: Table };
type Target = Subject & { viewer: unknown; recordId: string };
type Context = Subject & { decidedBy?: string | null; hook: Hook };
const nodeRequire = createRequire(import.meta.url);

async function visibleVersion({ app, table, recordId, viewer }: Target) {
    const acl = nodeRequire('../rlsGateway') as { compileAccessFilter(t: unknown, role: unknown, v: unknown, op: string): unknown };
    const compiler = nodeRequire('../queryCompiler') as { compileGetById(t: unknown, id: string, a: unknown): { sql: string; params: unknown[] } };
    const db = nodeRequire('../../stores/studioAppDbStore') as {
        query(owner: string, id: string, sql: string, params: unknown[]): Promise<{ rows: { updated_at?: unknown }[] }>;
    };
    const access = acl.compileAccessFilter(table, (viewer as Partial<Person> | null)?.role, viewer, 'read');
    const { sql, params } = compiler.compileGetById(table, recordId, access);
    return stamp((await db.query(app.userId, app.id, sql, params)).rows[0]?.updated_at);
}

function protectedTarget({ model, table }: Subject) {
    // Both sides of a relationship are protected. Use the same projection as
    // the transaction guard so any new rule kind is covered automatically.
    return !table.source && !!table.id && !!migrationPolicy(undefined, model)?.tables[table.id];
}

export async function reviewSnapshot(target: Target, read = visibleVersion): Promise<Hook | null> {
    if (!protectedTarget(target)) return {};
    const reviewedUpdatedAt = await read(target);
    if (!reviewedUpdatedAt) return null;
    return { reviewedUpdatedAt, reviewedRuleVersion: settingsOf(target.model)?.activeVersion };
}

/** Keep the established owner automation for unprotected rows only. A request
 * that predates a new rule cannot gain an owner's authority by waiting. */
export async function decisionWrite(input: Context, resolve = resolveDecisionViewer) {
    const { app, model, hook, decidedBy } = input;
    const target = protectedTarget(input);
    const ruleVersion = settingsOf(model)?.activeVersion ?? 0;
    if (!target && hook.reviewedRuleVersion === undefined) {
        return { viewer: { id: app.userId, role: 'owner' }, ruleVersion };
    }
    if (!target || !hook.reviewedUpdatedAt || hook.reviewedRuleVersion !== ruleVersion) {
        throw Error('The rules changed after this request. Ask for approval again.');
    }
    const person = decidedBy && await resolve(app.id, decidedBy, model);
    if (!person) throw Error('The person deciding can no longer update this record.');
    return { viewer: await withViewerAttributes(person, model), expectedUpdatedAt: hook.reviewedUpdatedAt, ruleVersion };
}
