/**
 * One request, one version: every office_edit of a file in one turn lands in ONE new version.
 *
 *   turnVersionOf(turn, line)        the version this turn made of a file line, or null
 *   keepTurnVersion(turn, input)     record (or replace) this turn's version of a line: the edits'
 *                                    changed refs and one-line summaries accumulate, the version
 *                                    number and the version it was made from stay those of the first edit
 *   replaceTurnFile(turn, card, …)   this turn's entry of the line in the turn's files becomes the new card's
 *   dropTurnVersion(turn, line)      undo_file_change: forget this turn's version of the line (its card and
 *                                    entry); nothing older is touched
 *
 * The first edit of a line in a turn takes the next number; a later edit in the same turn reads that version,
 * stores its bytes under a new key and answers with the SAME number, and its card replaces the earlier one
 * (core/agentRuntime/generatedFiles.mts replaces a card of the same name and source). Versions of earlier
 * turns and restores are never changed.
 */
import { versionFileOf, type ChatFile } from '../core/documents/chatFiles.mts';
import { lineOf } from '../core/documents/officeFileRef.mts';
import type { OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';

export interface TurnVersion {
    line: string;
    name: string;
    version: number;
    /** The version of an earlier turn (or the upload) this turn's version was made from. */
    derivedFrom: { name: string; version: number };
    changed: string[];
    summaries: string[];
    /** The card's address, so an undo can take that card back. */
    url: string;
    edits: number;
    /** A version of a library file: its document and the number the library gave it (core/documents/fileVersionWriter.mts). */
    library?: { documentId: string; version: number };
}

const records = new WeakMap<OfficeTurnFiles, Map<string, TurnVersion>>();
const keyOf = (line: string): string => line.toLowerCase();

function tableOf(turn: OfficeTurnFiles): Map<string, TurnVersion> {
    let table = records.get(turn);
    if (!table) {
        table = new Map();
        records.set(turn, table);
    }
    return table;
}

export function turnVersionOf(turn: OfficeTurnFiles | null | undefined, line: string): TurnVersion | null {
    return turn ? tableOf(turn).get(keyOf(line)) ?? null : null;
}

const SUMMARY_CHARS = 200;

/** Record this edit in the turn's version of its line; the merged record. */
export function keepTurnVersion(
    turn: OfficeTurnFiles | null | undefined,
    input: { line: string; name: string; version: number; derivedFrom: { name: string; version: number }; changed: readonly string[]; summary: string; url: string; library?: { documentId: string; version: number } },
): TurnVersion {
    const before = turnVersionOf(turn, input.line);
    // The library numbers its own versions: its answer stands (another writer may have added one in between).
    const version = input.library ? input.library.version : before?.version ?? input.version;
    const merged: TurnVersion = {
        line: input.line, name: input.name, version, derivedFrom: before?.derivedFrom ?? input.derivedFrom, ...(input.library ? { library: input.library } : {}),
        changed: [...new Set([...(before?.changed ?? []), ...input.changed])],
        summaries: [...(before?.summaries ?? []), ...(input.summary ? [input.summary] : [])],
        url: input.url, edits: (before?.edits ?? 0) + 1,
    };
    if (turn) tableOf(turn).set(keyOf(input.line), merged);
    return merged;
}

/** The one line the files list keeps for the turn's version: every edit's summary, cut. */
export function turnSummary(record: TurnVersion): string {
    const line = record.summaries.join('; ');
    return line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS - 1)}…` : line;
}

const inLine = (file: ChatFile, line: string): boolean => lineOf({ name: file.name, line: file.line }).toLowerCase() === line.toLowerCase();

/** The turn's files with this turn's entry of the line replaced by the card's (or added). */
export function replaceTurnFile(turn: OfficeTurnFiles | null | undefined, card: Record<string, unknown>, line: string, known: ChatFile[], userId: string): void {
    if (!turn) return;
    const file = versionFileOf(card.officeOf as Parameters<typeof versionFileOf>[0], known, userId);
    if (!file) return;
    turn.versions = [...turn.versions.filter((v) => !inLine(v, line)), file];
}

/** Forget this turn's version of a line; the record that was dropped, or null when the turn made none. */
export function dropTurnVersion(turn: OfficeTurnFiles | null | undefined, line: string): TurnVersion | null {
    const record = turnVersionOf(turn, line);
    if (!turn || !record) return null;
    tableOf(turn).delete(keyOf(line));
    turn.versions = turn.versions.filter((v) => !inLine(v, line));
    return record;
}
