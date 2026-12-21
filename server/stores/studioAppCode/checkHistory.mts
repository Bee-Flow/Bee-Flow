/** Studio's owner undo/redo can reverse checks added in the same private
 * proposal as the UI they test. The browser never supplies a check id, a
 * fingerprint, or a switch for hiding a test. Keep the original revision.
 */
import type { ProposedTest } from './proposalTests.mts';
import type { Queryable } from '../studioApp/tests.mts';
import { hashDefinition } from '../../utils/definitionHash.mts';

type Transition = {
    appId: string;
    previous: Record<string, unknown>;
    definition: Record<string, unknown>;
    version: number;
    ownerEdit: boolean;
    proposed?: ProposedTest[];
};

function addedTests(proposed: ProposedTest[]) {
    return proposed.flatMap(({ before, next }) =>
        !before && next.kind === 'component' && next.origin === 'ai' && next.revision === 1 ? [next.id] : []);
}

/** Called under the studio_apps row lock, after both the files and the
 * checks have been written. Never attach an existing test to an edit.
 * An update, a confirmation, or a recorded run takes a check out of undo. */
export async function syncCheckHistory(db: Queryable, change: Transition) {
    const { appId, previous, definition, version, proposed, ownerEdit } = change;
    if (!previous.code && !definition.code) return;
    if (proposed) {
        const ids = addedTests(proposed);
        if (!ids.length) return;
        const from = hashDefinition(previous);
        const to = hashDefinition(definition);
        if (from === to) return;
        await db.query(
            `UPDATE studio_app_tests SET draft_change = $3::jsonb
              WHERE app_id = $1 AND id = ANY($2::text[]) AND kind = 'component'
                AND revision = 1 AND origin = 'ai' AND undone_at IS NULL`,
            [appId, ids, JSON.stringify({ from, to, version: version + 1 })]);
        return;
    }
    if (ownerEdit) await reverseChecks(db, change);
}

/** Only an exact reversal of the immediately preceding version qualifies.
 * A concurrent user edit or a publication must not lose its checks. The
 * target unique index protects an independently reused name on redo. */
async function reverseChecks(db: Queryable, { appId, previous, definition, version }: Transition) {
    const { rows } = await db.query(
        `SELECT t.id FROM studio_app_tests t
          WHERE t.app_id = $1 AND t.draft_change ->> 'version' = $2
            AND t.kind = 'component' AND t.origin = 'ai' AND t.revision = 1
            AND t.confirmed_by IS NULL AND t.last_run_at IS NULL
            AND NOT EXISTS (
                SELECT 1 FROM studio_app_tests live
                 WHERE live.app_id = t.app_id AND live.undone_at IS NULL AND live.id <> t.id
                   AND (live.kind, live.target_key, live.name) = (t.kind, t.target_key, t.name))
            AND NOT EXISTS (SELECT 1 FROM studio_apps a WHERE a.id = t.app_id AND a.published_at >= t.created_at)
          ORDER BY t.id FOR UPDATE`, [appId, String(version)]);
    if (!rows.length) return;
    await db.query(
        `UPDATE studio_app_tests
            SET undone_at = CASE WHEN undone_at IS NULL THEN NOW() ELSE NULL END,
                draft_change = draft_change || jsonb_build_object('version', $5::int)
          WHERE app_id = $1 AND id = ANY($2::text[])
            AND (CASE WHEN undone_at IS NULL THEN draft_change ->> 'to' ELSE draft_change ->> 'from' END) = $3
            AND (CASE WHEN undone_at IS NULL THEN draft_change ->> 'from' ELSE draft_change ->> 'to' END) = $4`,
        [appId, rows.map(row => row.id), hashDefinition(previous), hashDefinition(definition), version + 1]);
}
