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
const log = nodeRequire('../../telemetry/log') as { warn(...args: unknown[]): void };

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

/** Notes a gap in the attention list (routes/studio/attentionChecks.js gapCollector). */
type Miss = (label: string) => void;

/** Where the failed moves are read (core/dataEngine/studioPgMigrationIo.mts failedMoves). */
export type FailedMoves = { failedMoves(appIds: string[]): Promise<Array<{ id: string; problems: MoveProblem[] }>> };

/**
 * The apps of `owned` whose data could not be moved, with the fields why: one query. A failed read
 * is the gap `apps:engine`, never an app without problems.
 */
export async function notMovedOf(engine: FailedMoves, owned: Array<{ id: string; name?: string | null }>, miss: Miss): Promise<NotMovedApp[]> {
    try {
        const failed = await engine.failedMoves(owned.map((a) => a.id));
        const nameOf = new Map(owned.map((a) => [a.id, a.name ?? null]));
        return failed.filter((f) => nameOf.has(f.id)).map((f) => ({ id: f.id, name: nameOf.get(f.id) ?? null, problems: f.problems }));
    } catch (err) {
        miss('apps:engine');
        log.warn('[StudioAttention] app engine state failed:', (err as Error)?.message || err);
        return [];
    }
}

/** The rows of those apps; one that cannot be built is the gap `apps:engine`. */
export function notMovedFindings(apps: unknown, miss: Miss): Finding[] {
    const out: Finding[] = [];
    for (const app of Array.isArray(apps) ? apps as NotMovedApp[] : []) {
        try {
            out.push(notMovedFinding(app));
        } catch (err) {
            miss('apps:engine');
            log.warn('[StudioAttention] could not build a row:', (err as Error)?.message || err);
        }
    }
    return out;
}

/** "Show me" of that row: the app's data model, not its canvas. Null for any other row. */
export function notMovedLink(finding: { code?: string; targetRef?: { id?: string | null } | null } | null | undefined): string | null {
    const id = finding?.targetRef?.id;
    if (!finding || finding.code !== DATA_NOT_MOVED || !id) return null;
    return `/app/studio/apps/${encodeURIComponent(String(id))}/data`;
}
