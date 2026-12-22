/**
 * The module specifiers a source file names, read before the type check runs (typecheck.mts): what
 * an `import … from`, `export … from`, `import '…'`, `import('…')`, `require('…')` or
 * `import x = require('…')` names, and the runtime a `@jsxImportSource` pragma names. A small
 * scanner over the text that skips comments, strings and template literals; no regular expression
 * runs over the code. It does not know regular expression literals or JSX text, so it is the first
 * line only: the type check answers an unresolved or outside module the same way (typecheck.mts).
 *
 * `importRefusal` says, the same way for every refused specifier, that only the files of the code and
 * the modules the frame offers can be imported. Whether something of that name exists anywhere never
 * changes the answer: the compiler does not run on a file that names another module.
 */

import { joinTreePath, localImportProblem } from '../../shared/appCode/build.mjs';

export type Specifier = { spec: string; line: number; col: number; offset: number };

const isIdentChar = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_' || c === '$';
const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r';

/** The end (exclusive) of the string or template literal that starts at `i` with `quote`. */
function literalEnd(text: string, i: number, quote: string): number {
    let j = i + 1;
    while (j < text.length && text[j] !== quote) {
        if (text[j] === '\\') j += 1;
        else if (quote !== '`' && text[j] === '\n') break;
        j += 1;
    }
    return Math.min(j + 1, text.length);
}

/** The last word and the last mark before position `i`, skipping spaces and comments already left out. */
function previousTokens(tokens: readonly string[]): { last: string; beforeLast: string } {
    return { last: tokens[tokens.length - 1] ?? '', beforeLast: tokens[tokens.length - 2] ?? '' };
}

/** Does a string literal after these tokens name a module? */
function namesModule(tokens: readonly string[]): boolean {
    const { last, beforeLast } = previousTokens(tokens);
    if (last === 'from' || last === 'import') return true;
    // import('x'), require('x'), import x = require('x')
    return last === '(' && (beforeLast === 'import' || beforeLast === 'require');
}

/** The line and column (1-based) of offset `i`. */
function position(text: string, i: number): { line: number; col: number } {
    let line = 1;
    let start = 0;
    for (let k = 0; k < i; k += 1) if (text[k] === '\n') { line += 1; start = k + 1; }
    return { line, col: i - start + 1 };
}

/** Where a comment that starts at `i` ends (exclusive), or -1 when no comment starts there. */
function commentEnd(text: string, i: number): number {
    if (text[i] !== '/') return -1;
    if (text[i + 1] === '/') { const end = text.indexOf('\n', i); return end < 0 ? text.length : end; }
    if (text[i + 1] === '*') { const end = text.indexOf('*/', i + 2); return end < 0 ? text.length : end + 2; }
    return -1;
}

/**
 * The module a `@jsxImportSource <name>` pragma in a comment makes the compiler resolve
 * (`<name>/jsx-runtime`), or null.
 */
function pragmaSpec(comment: string): string | null {
    const at = comment.indexOf('@jsxImportSource');
    if (at < 0) return null;
    let i = at + '@jsxImportSource'.length;
    while (i < comment.length && isSpace(comment[i])) i += 1;
    let j = i;
    while (j < comment.length && !isSpace(comment[j]) && comment[j] !== '*') j += 1;
    return j > i ? `${comment.slice(i, j)}/jsx-runtime` : null;
}

/** Where the word that starts at `i` ends (exclusive). */
function wordEnd(text: string, i: number): number {
    let j = i;
    while (j < text.length && isIdentChar(text[j])) j += 1;
    return j;
}

/** The module specifiers `text` names, in order. */
export function importSpecifiers(text: string): Specifier[] {
    const out: Specifier[] = [];
    const tokens: string[] = [];
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        const comment = commentEnd(text, i);
        if (comment >= 0) {
            const pragma = pragmaSpec(text.slice(i, comment));
            if (pragma) out.push({ spec: pragma, offset: i, ...position(text, i) });
            i = comment;
            continue;
        }
        if (isSpace(c)) { i += 1; continue; }
        if (c === '"' || c === "'" || c === '`') {
            const end = literalEnd(text, i, c);
            const body = text.slice(i + 1, end - 1);
            // A template literal with a substitution names no module the compiler resolves.
            if (namesModule(tokens) && !(c === '`' && body.includes('${'))) out.push({ spec: body, offset: i, ...position(text, i) });
            tokens.push('"');
            i = end;
            continue;
        }
        const end = isIdentChar(c) ? wordEnd(text, i) : i + 1;
        tokens.push(text.slice(i, end));
        i = end;
    }
    return out;
}

/**
 * Why `spec`, named in `file`, may not be imported, or null: a relative path that stays inside the
 * code, or a module the frame offers (`modules`), may be. One sentence for every other specifier.
 */
export function importRefusal(file: string, spec: string, modules: readonly string[]): string | null {
    const local = spec.startsWith('./') || spec.startsWith('../') || (spec.startsWith('@/') && modules.includes('@/*'));
    if (local && joinTreePath(file, spec) !== null && !spec.includes('\\')) return localImportProblem(file, spec);
    if (modules.includes(spec)) return null;
    if (libraryFileOf(spec, modules)) return null;
    return `"${spec}" cannot be imported: app code imports its own files with a relative path ('./Row') and these modules: ${modules.join(', ')}.`;
}

/** A file of a library the app pins (`@org/<name>/<file>`, `@org/<name>` itself is a module): no "." or ".." segment. */
function libraryFileOf(spec: string, modules: readonly string[]): boolean {
    if (!spec.startsWith('@org/')) return false;
    const slash = spec.indexOf('/', '@org/'.length);
    if (slash < 0 || !modules.includes(spec.slice(0, slash))) return false;
    return spec.slice(slash + 1).split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}
