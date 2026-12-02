/**
 * The 'docx.selection' worker job: what a person selected in the panel of a Word document, as the
 * compact block of ./selection.mts, resolved against the package it is given.
 *
 *   args   { refs: ["p:1A2B0005", "t2!A1:B1"], file?: "Report.docx v3 = latest" }
 *   result { text, known: [ref], unknown: [ref], roles: { ref: paragraph | heading | cell | table } }
 */
import type { OoxmlPackage } from '../package.mts';
import { openDocx } from './model.mts';
import { describeSelection, type WordSelection } from './selection.mts';

export function run(pkg: OoxmlPackage, args: unknown): { result: WordSelection } {
    const a = (args && typeof args === 'object' ? args : {}) as { refs?: unknown; file?: unknown };
    const refs = Array.isArray(a.refs) ? a.refs.filter((r): r is string => typeof r === 'string') : [];
    return { result: describeSelection(openDocx(pkg), refs, typeof a.file === 'string' ? { file: a.file } : {}) };
}
