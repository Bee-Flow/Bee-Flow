/**
 * The facts line an Office upload's text ends with, and what its sidecar keeps
 * about the original (format, packageHash).
 *
 *   [File facts: Word document (.docx); 12 pages; contains macros (kept, never run);
 *    digitally signed; 3 comments; 5 tracked changes; track changes is on.]
 *
 * Built from the metadata reader's flags ('meta.inspect', core/documents/ooxml/),
 * so it names nobody: no author, no last editor, no comment author (those are in
 * office_inspect's metadata view, when the person asks). A file the reader cannot
 * open says why in the same line when that is useful (a password); for a file that
 * is no Office package (an old .xls, a CSV) there is no line.
 */
import type { OfficeFlags } from './ooxml/flags.mts';
import type { OfficeMetadata } from './ooxml/metadata.mts';
import type { OoxmlJobRequest, OoxmlJobResult } from './ooxml/worker.mts';
import { isOfficeFileError } from './ooxml/errors.mts';
import { sha256 } from './officeFileVersions.mts';

const NOUN: Readonly<Record<string, string>> = {
    docx: 'Word document', docm: 'Word document with macros', xlsx: 'Excel workbook', xlsm: 'Excel workbook with macros',
    pptx: 'PowerPoint presentation', pptm: 'PowerPoint presentation with macros',
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function countFacts(flags: OfficeFlags, metadata: OfficeMetadata, sheets: number | null): string[] {
    const d = metadata.document;
    const out: string[] = [];
    if (sheets) out.push(plural(sheets, 'sheet', 'sheets'));
    if (flags.family === 'presentation' && d.slides) out.push(plural(d.slides, 'slide', 'slides'));
    if (flags.family === 'document' && d.pages) out.push(plural(d.pages, 'page', 'pages'));
    return out;
}

function hiddenFacts(flags: OfficeFlags): string[] {
    const h = flags.hidden;
    const out: string[] = [];
    if (h.sheets.length) out.push(`hidden sheets: ${h.sheets.map((s) => `${s.name} (${s.state === 'veryHidden' ? 'very hidden' : 'hidden'})`).join(', ')}`);
    if (h.slides.length) out.push(`hidden slides: ${h.slides.join(', ')}`);
    if (h.sheetsWithHiddenRows.length) out.push(`hidden rows in ${h.sheetsWithHiddenRows.join(', ')}`);
    if (h.sheetsWithHiddenColumns.length) out.push(`hidden columns in ${h.sheetsWithHiddenColumns.join(', ')}`);
    return out;
}

function protectionFacts(flags: OfficeFlags): string[] {
    const p = flags.protection;
    const out: string[] = [];
    if (p.protectedSheets.length) out.push(`protected sheets: ${p.protectedSheets.join(', ')}`);
    if (p.workbookStructureLocked) out.push('the sheet structure is locked');
    if (p.documentRestriction) out.push(`editing is restricted (${p.documentRestriction})`);
    if (p.presentationModifyPassword) out.push('a password is asked before changes');
    return out;
}

function contentFacts(flags: OfficeFlags): string[] {
    const out: string[] = [];
    if (flags.macros.present) out.push('contains macros (kept as they are, never run)');
    if (flags.signed) out.push('digitally signed');
    if (flags.comments.count) out.push(plural(flags.comments.count, 'comment', 'comments'));
    if (flags.trackedChanges.count) out.push(plural(flags.trackedChanges.count, 'tracked change', 'tracked changes'));
    if (flags.trackRevisionsOn) out.push('track changes is on');
    if (flags.external.total) out.push(`${plural(flags.external.total, 'link', 'links')} to other files or sites (not opened)`);
    if (flags.embedded.length) out.push(plural(flags.embedded.length, 'embedded object', 'embedded objects'));
    if (flags.sensitivityLabels.length) out.push('carries a sensitivity label');
    if (flags.personalMetadata) out.push('names of people in its properties');
    return out;
}

/** The facts line of an Office package, from the metadata reader's result. */
export function officeFactsLine(flags: OfficeFlags, metadata: OfficeMetadata, sheets: number | null = null): string {
    const head = `${NOUN[flags.format] ?? 'Office file'} (.${flags.format})`;
    const facts = [head, ...countFacts(flags, metadata, sheets), ...contentFacts(flags), ...protectionFacts(flags), ...hiddenFacts(flags)];
    return `[File facts: ${facts.join('; ')}.]`;
}

export interface OfficeUploadFacts {
    /** '' when there is nothing to say. */
    line: string;
    /** The Office format, when the file is an Office package. */
    format?: string;
    packageHash: string;
}

export type RunJob = (request: OoxmlJobRequest) => Promise<OoxmlJobResult>;

const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';

/** The number of worksheets, from the package's parts. */
async function sheetCount(buffer: Buffer, runJob: RunJob): Promise<number | null> {
    const probe = (await runJob({ handler: 'package.probe', buffer })).result as { parts?: Array<{ contentType?: string }> };
    const n = (probe.parts ?? []).filter((p) => p.contentType === SHEET_TYPE).length;
    return n > 0 ? n : null;
}

/** What an Office upload's sidecar keeps, and the facts line its text ends with. Never throws. */
export async function readOfficeUploadFacts(buffer: Buffer, runJob: RunJob): Promise<OfficeUploadFacts> {
    const packageHash = sha256(buffer);
    try {
        const { result } = await runJob({ handler: 'meta.inspect', buffer, args: { images: false } });
        const { flags, metadata } = result as { flags: OfficeFlags; metadata: OfficeMetadata };
        const sheets = flags.family === 'spreadsheet' ? await sheetCount(buffer, runJob) : null;
        return { line: officeFactsLine(flags, metadata, sheets), format: flags.format, packageHash };
    } catch (err) {
        if (isOfficeFileError(err) && err.code === 'encrypted') return { line: '[File facts: protected with a password, so it cannot be read or changed here.]', packageHash };
        return { line: '', packageHash };
    }
}
