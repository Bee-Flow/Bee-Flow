/** The builder can address the exact version it just read by line. All
 * ranges refer to the untouched file, even when an earlier edit adds rows. */
import { applySourceEdits, SOURCE_EDITS_MAX, SourceEditFailure, sourceEditsProblem, type SourceEdit } from '../../utils/sourceEdits.mts';

type Range = { startLine: number; endLine: number; replace: string };
type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export const RANGE_HINT = 'For app_code_edit pass this version and edits:[{startLine,endLine,replace}]. Use the original 1-based inclusive lines. To insert before N use N and N-1. Omit line-number prefixes from replace and preserve existing data-bf-part values.';

function isRange(edit: Obj): edit is Range {
    return Number.isSafeInteger(edit.startLine) && Number.isSafeInteger(edit.endLine)
        && typeof edit.replace === 'string' && !Object.hasOwn(edit, 'find');
}

function editLines(source: string, edits: unknown[], version?: number) {
    if (version === undefined) throw new SourceEditFailure('Editing by line requires the exact file version.', RANGE_HINT);
    const lines = source.replaceAll('\r\n', '\n').split('\n');
    const ordered = edits.map((e, i) => {
        if (!object(e) || !isRange(e) || e.startLine < 1 || e.endLine < e.startLine - 1 || e.endLine > lines.length) {
            throw new SourceEditFailure(`edits[${i}] must name a range in lines 1–${lines.length}. Use only one edit format per call.`, RANGE_HINT);
        }
        return e;
    }).sort((a, b) => a.startLine - b.startLine);
    const out: string[] = [];
    let at = 0;
    let previous = 0;
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    for (const { startLine, endLine, replace } of ordered) {
        if (startLine <= at || startLine === previous) throw new SourceEditFailure('Line ranges overlap. Nothing was changed.', RANGE_HINT);
        if (at < startLine - 1) out.push(lines.slice(at, startLine - 1).join('\n'));
        if (replace) {
            const text = replace.replaceAll('\r\n', '\n');
            out.push(endLine < lines.length && text.endsWith('\n') ? text.slice(0, -1) : text);
        }
        previous = startLine;
        at = endLine;
    }
    if (at < lines.length) out.push(lines.slice(at).join('\n'));
    return out.join('\n').replaceAll('\n', newline);
}

export function editProjectText(source: string, edits: unknown, path: string, version?: number): string {
    if (!Array.isArray(edits) || !edits.length || edits.length > SOURCE_EDITS_MAX) {
        throw new SourceEditFailure(`Supply 1–${SOURCE_EDITS_MAX} edits.`, RANGE_HINT);
    }
    if (edits.some(e => object(e) && ('startLine' in e || 'endLine' in e))) return editLines(source, edits, version);
    const problem = sourceEditsProblem(edits);
    if (problem) throw new SourceEditFailure(problem, RANGE_HINT);
    try {
        return applySourceEdits(source, edits as SourceEdit[], `app_code_read { path: ${JSON.stringify(path)} }`);
    } catch (e) {
        if (!(e instanceof SourceEditFailure)) throw e;
        throw new SourceEditFailure(e.message + ' Retry using line ranges.', RANGE_HINT);
    }
}
