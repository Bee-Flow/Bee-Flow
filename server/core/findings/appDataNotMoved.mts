/**
 * The attention row for an app whose data could not be moved to the new database (Postgres):
 * its move at start failed (core/dataEngine/studioPgMoveProblems.mts), so its data requests
 * answer 503 engine_not_moved until its owner changes the fields and saves the data model, which
 * moves it. Studio Home's "Needs attention" shows it to the owner (routes/studio/attentionChecks.js,
 * source appValidation), and "Show me" opens the app's data model.
 */

import { createRequire } from 'node:module';

import type { MoveProblem } from '../dataEngine/studioPgMoveProblems.mts';

const nodeRequire = createRequire(import.meta.url);
const { makeFinding } = nodeRequire('./finding') as { makeFinding(input: Record<string, unknown>): Finding };

type Finding = { code: string; severity: string; kind: string; targetRef?: { kind?: string; id?: string | null } | null; message: string; remediation?: string };

export const DATA_NOT_MOVED = 'app.data_not_moved';

/** How many fields one row names before it says "and n more". */
const MAX_NAMED_FIELDS = 5;

export type NotMovedApp = { id: string; name?: string | null; problems: MoveProblem[] };

function whatToDo(problems: MoveProblem[]): string {
    const named = problems.map((p) => (p.field ? `${p.table}.${p.field}` : p.table));
    if (!named.length) return 'Open its data model to see why.';
    const shown = named.slice(0, MAX_NAMED_FIELDS).join(', ');
    const more = named.length > MAX_NAMED_FIELDS ? ` and ${named.length - MAX_NAMED_FIELDS} more` : '';
    const count = named.length === 1 ? '1 field' : `${named.length} fields`;
    return `Open its data model and change ${count}: ${shown}${more}. Saving the data model moves the data.`;
}

/** One error row per app whose data was not moved. */
export function notMovedFinding(app: NotMovedApp): Finding {
    const name = typeof app.name === 'string' && app.name.trim() ? `"${app.name.trim()}"` : 'this app';
    return makeFinding({
        code: DATA_NOT_MOVED,
        severity: 'error',
        kind: 'app',
        targetRef: { kind: 'app', id: app.id, title: app.name || undefined },
        message: `The data of ${name} could not be moved to the new database`,
        remediation: whatToDo(Array.isArray(app.problems) ? app.problems : []),
    });
}

/** "Show me" of that row: the app's data model, not its canvas. Null for any other row. */
export function notMovedLink(finding: { code?: string; targetRef?: { id?: string | null } | null } | null | undefined): string | null {
    const id = finding?.targetRef?.id;
    if (!finding || finding.code !== DATA_NOT_MOVED || !id) return null;
    return `/app/studio/apps/${encodeURIComponent(String(id))}/data`;
}
