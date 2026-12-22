/**
 * What app code may import, as the type check answers it (typecheck.mts): an import the scanner
 * (importSpecs.mts) refuses is never compiled, and after a clean scan every module the compiler could
 * not resolve that is neither a file of the code nor an offered module gets the same refusal, so no
 * answer depends on what exists outside the code.
 */

import path from 'node:path';
import { parse, tokTypes } from '@babel/parser';
import { importRefusal, importSpecifiers, type Specifier } from './importSpecs.mts';
import type { TypeDiagnostic } from './typecheck.mts';

type Refusal = { s: Specifier; why: string };
type Token = { start: number; end: number; type: unknown };

/** A label like <p>Import from "CSV"</p> is not an import. Only reconsider
 * scanner refusals inside a parser-confirmed JSX text token. Expressions,
 * actual imports and every refusal in a file that cannot parse stay gated. */
function outsideLabels(file: string, text: string, refused: Refusal[]) {
    if (!refused.length || !file.endsWith('.tsx')) return refused;
    let tokens: Token[];
    try {
        tokens = parse(text, { sourceType: 'module', plugins: ['typescript', 'jsx'], attachComment: false, tokens: true }).tokens ?? [];
    } catch {
        return refused;
    }
    let i = 0;
    return refused.filter(({ s }) => {
        while (i < tokens.length && tokens[i].end <= s.offset) i++;
        const token = tokens[i];
        return !token || token.start > s.offset || token.type !== tokTypes.jsxText;
    });
}

/**
 * The import of every file that names neither a file of the code (a relative path that stays inside
 * it) nor a module the check offers (`modules`), as one refusal each (BF1002): the compiler never
 * runs on such code, so no answer depends on what exists outside the code.
 */
export function refusedImports(files: Record<string, string>, modules: readonly string[]): TypeDiagnostic[] {
    return Object.entries(files).flatMap(([file, text]) => {
        const refused = importSpecifiers(text).map(s => ({ s, why: importRefusal(file, s.spec, modules) }))
            .filter((x): x is Refusal => x.why !== null);
        return outsideLabels(file, text, refused)
            .map(({ s, why }) => ({ file, line: s.line, col: s.col, code: 'BF1002', source: 'prescan', message: why }));
    });
}

/** The sentence of an import that app code cannot make, whether the scanner or the compiler found it. */
export const IMPORT_REFUSED = 'The code imports something app code cannot import; the type check did not run.';

/** The compiler's codes for a module, type definition or file it could not find or read. */
const UNRESOLVED_CODES: ReadonlySet<string> = new Set(['2307', '2792', '2875', '1260', '7016', '2688', '6053', '6231', '2882']);

/** The first quoted name in a compiler message ('…' or "…"), or null. */
function quotedName(message: string): string | null {
    for (const q of ["'", '"']) {
        const open = message.indexOf(q);
        const close = open < 0 ? -1 : message.indexOf(q, open + 1);
        if (close > open + 1) return message.slice(open + 1, close);
    }
    return null;
}

/**
 * Whether the compiler's output names a module it could not resolve that is neither a file of the
 * code nor an offered module: every line of the output is read (not only the diagnostics listed).
 */
export function unresolvedOutside(output: string, dir: string, modules: readonly string[]): boolean {
    for (const raw of output.split('\n')) {
        const at = raw.indexOf('error TS');
        if (at < 0) continue;
        const rest = raw.slice(at + 'error TS'.length);
        const colon = rest.indexOf(':');
        if (colon < 0 || !UNRESOLVED_CODES.has(rest.slice(0, colon).trim())) continue;
        const name = quotedName(rest.slice(colon + 1));
        const open = raw.lastIndexOf('(', at);
        const file = open > 0 ? path.relative(dir, path.resolve(dir, raw.slice(0, open))).split(path.sep).join('/') : '';
        if (name === null || !file || file.startsWith('..') || importRefusal(file, name, modules) !== null) return true;
    }
    return false;
}
