/** A test proposed with a visual edit lands in the same transaction. The
 * approved revision must still be the one checked by the builder's guard
 * against weakening a test. Concurrent creations are conflicts too. */
import { makeTestWrites, type Queryable, type TestInput, type TestRow } from '../studioApp/tests.mts';
import { envInt } from '../../utils/envNumber.mts';

export type ProposedTest = { input: TestInput; before: TestRow | null; next: TestRow };

/** The app row is locked before this query, preventing new references via FK.
 * Hold each matching test until the definition and the proposed tests land. */
async function lockCheckedTests(db: Queryable, appId: string, checked: Map<string, number>) {
    const { rows } = await db.query(
        `SELECT id, revision FROM studio_app_tests
          WHERE app_id = $1 AND undone_at IS NULL AND (kind = 'component' OR id = ANY($2::text[]))
          ORDER BY id FOR UPDATE`, [appId, [...checked.keys()]]);
    return rows.length === checked.size && rows.every(r => checked.get(String(r.id)) === Number(r.revision));
}

export async function commitProposedTests(db: Queryable, appId: string, tests: ProposedTest[] = [], checked?: Map<string, number>) {
    if (!checked) return !tests.length;
    if (!await lockCheckedTests(db, appId, checked)) return false;
    for (const { before, next, input } of tests) {
        if (appId !== next.appId) return false;
        if (before && checked.get(before.id) !== before.revision) return false;
        const writes = makeTestWrites(db, async () => {}, () => envInt('STUDIO_APP_TEST_REVISIONS', 50, { min: 0 }), () => next.id);
        const saved = await writes.upsertTest(appId, input);
        if (saved.created !== !before || saved.test.id !== next.id || saved.test.revision !== next.revision) return false;
    }
    return true;
}
