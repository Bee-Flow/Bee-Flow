/**
 * office_inspect { view: "compare", against?: "original" | <version> } on a workbook: this version against the
 * person's original (version 1 of the file's line, the upload) or another version, by values: which cells changed,
 * and how many formula results (totals) stayed the same (../core/documents/ooxml/xlsx/compareValues.mts).
 *
 *   compareView(file, args, files, userId, deps) -> { file, view: 'compare', text } | { error }
 */
import { lineOf, type ResolvedOfficeFile } from '../core/documents/officeFileRef.mts';
import { readOwnFile, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
import type { OoxmlJobRequest, OoxmlJobResult } from '../core/documents/ooxml/worker.mts';
import { compareValues } from '../core/documents/ooxml/xlsx/compareValues.mts';
import type { WorkbookValues } from '../core/documents/ooxml/xlsx/valuesJob.mts';
import { formatFamily } from './officeFileToolDefs.mts';

export interface CompareDeps {
    runJob(request: OoxmlJobRequest): Promise<OoxmlJobResult>;
    storage: OfficeStorage;
    limits: { maxFileBytes: number };
}

type Result = Record<string, unknown>;

/** The version `against` names: "original" (or nothing) is 1, else a number or "v2". */
function versionAsked(raw: unknown): number | null {
    if (raw === undefined || raw === null || raw === '' || raw === 'original') return 1;
    const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    const n = Number(text.startsWith('v') ? text.slice(1) : text);
    return Number.isInteger(n) && n >= 1 ? n : null;
}

/** The file of `line` with `version` (the newest such entry), or null. */
function versionOf(files: readonly ResolvedOfficeFile[], line: string, version: number): ResolvedOfficeFile | null {
    let found: ResolvedOfficeFile | null = null;
    for (const f of files) if (lineOf(f).toLowerCase() === line.toLowerCase() && f.version === version) found = f;
    return found;
}

async function valuesOf(file: ResolvedOfficeFile, userId: string, deps: CompareDeps): Promise<WorkbookValues | { error: string }> {
    const bytes = await readOwnFile(file.storageKey, userId, deps.storage, deps.limits.maxFileBytes);
    return (await deps.runJob({ handler: 'xlsx.values', buffer: bytes })).result as WorkbookValues | { error: string };
}

export async function compareView(file: ResolvedOfficeFile, args: Result, files: readonly ResolvedOfficeFile[], userId: string, deps: CompareDeps): Promise<Result> {
    if (formatFamily(file.format || file.name) !== 'xlsx') return { error: 'The compare view is for Excel workbooks; for other files compare with view "overview" or the layout of each version.' };
    const against = versionAsked(args.against);
    if (against === null) return { error: 'against is "original" or a version number such as 2.' };
    if (against === file.version) return { error: `This is version ${against} itself; compare it with another version.` };
    const other = versionOf(files, lineOf(file), against);
    if (!other) return { error: `"${file.name}" has no version ${against} in this conversation.` };
    const [before, after] = await Promise.all([valuesOf(other, userId, deps), valuesOf(file, userId, deps)]);
    if ('error' in before) return before;
    if ('error' in after) return after;
    const lines = compareValues(before, after, { file: file.name, version: file.version, against, original: against === 1 });
    return { file: { name: file.name, version: file.version }, view: 'compare', text: lines.join('\n') };
}
