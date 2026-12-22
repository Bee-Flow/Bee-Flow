/**
 * Vite can discover files independently of resolveId (globs, worker and URL transforms).
 * Parse those constructs before Vite sees them, including in currently unused modules.
 * Dynamic edges are literal project imports or scoped Vite globs. No host configuration,
 * arbitrary URLs, ambient module declarations or compiler suppression directives.
 */
import { parse } from '@babel/parser';
import type { CallExpression, Node } from '@babel/types';
import { homeOf, importProblem, localImportProblem } from '../../../shared/appCode/build.mjs';
import { problem, ProjectError, type Diagnostic, type Project } from './project.mts';

type Source = { project: Project; file: string; topLevelAwait?: Diagnostic };
const TS = ['@ts-nocheck', '@ts-ignore', '@ts-expect-error', '@jsxImportSource', 'sourceMappingURL='];
const GLOB_OPTIONS = new Map([['eager', 'BooleanLiteral'], ['import', 'StringLiteral'], ['caseSensitive', 'BooleanLiteral']]);

function atNode(src: Source, node: Node, message: string, code?: string): Diagnostic {
    const d = problem(src.file, message, code);
    return { ...d, line: node.loc?.start.line ?? 1, col: (node.loc?.start.column ?? 0) + 1 };
}

function fail(src: Source, node: Node, message: string, code?: string): never {
    throw new ProjectError(atNode(src, node, message, code));
}

function gateSpec(src: Source, node: Node, spec: string): void {
    const { packages, libraries } = src.project;
    const refusal = importProblem(spec, packages, libraries);
    if (refusal) fail(src, node, refusal, 'BF1002');
    if (packages.includes(spec) || spec.startsWith('@org/')) return;
    const local = localImportProblem(src.file, spec);
    if (local) fail(src, node, local, 'BF1002');
}

function literal(node?: Node | null): string | null {
    if (node?.type === 'StringLiteral') return node.value;
    if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked ?? null;
    return null;
}

function safePattern(file: string, raw: string): boolean {
    const spec = raw.startsWith('!') ? raw.slice(1) : raw;
    const absolute = spec.startsWith('/') || spec.startsWith('@/');
    if (absolute && homeOf(file)) return false;
    if (!absolute && !spec.startsWith('./') && !spec.startsWith('../')) return false;
    if (spec.includes('\\') || spec.includes(':') || spec.includes('//')) return false;
    const relative = spec.startsWith('/') ? '@' + spec : spec;
    if (localImportProblem(file, relative)) return false;
    // Once the first wildcard is encountered traversal cannot be validated lexically.
    let remaining = relative;
    while (remaining.startsWith('../')) remaining = remaining.slice(3);
    return !remaining.includes('..');
}

function gateGlob(src: Source, call: CallExpression): void {
    const [arg, options] = call.arguments;
    const targets = arg?.type === 'ArrayExpression' ? arg.elements : [arg];
    for (const target of targets) {
        const pattern = literal(target);
        if (!pattern || !safePattern(src.file, pattern)) {
            fail(src, call, 'import.meta.glob needs a literal pattern inside this project, such as "./pages/*.tsx".', 'BF2005');
        }
    }
    if (!options) return;
    if (options.type !== 'ObjectExpression' || call.arguments.length > 2) fail(src, call, 'Use literal options for import.meta.glob.');
    for (const item of options.properties) {
        if (item.type !== 'ObjectProperty' || item.computed) fail(src, item, 'Use literal options for import.meta.glob.');
        const key = item.key.type === 'Identifier' ? item.key.name : literal(item.key);
        if (!key || GLOB_OPTIONS.get(key) !== item.value.type) fail(src, item, 'Use eager, import or caseSensitive with a literal value for import.meta.glob.');
    }
}

function gateMeta(src: Source, node: Node, parent?: Node, grandparent?: Node): void {
    if (parent?.type === 'MemberExpression' && parent.property.type === 'Identifier' && !parent.computed) {
        if (parent.property.name === 'env') return;
        if (parent.property.name === 'glob' && grandparent?.type === 'CallExpression' && grandparent.callee === parent) {
            return gateGlob(src, grandparent);
        }
    }
    fail(src, node, 'Use import.meta.glob to select project files, or import an image or font directly.', 'BF2005');
}

function checkNode(src: Source, node: Node, parent?: Node, grandparent?: Node): void {
    switch (node.type) {
        case 'ImportDeclaration':
        case 'ExportNamedDeclaration':
        case 'ExportAllDeclaration':
            if (node.source) gateSpec(src, node, node.source.value);
            break;
        case 'TSImportType':
            gateSpec(src, node, node.argument.value);
            break;
        case 'ImportExpression': {
            const spec = literal(node.source);
            if (!spec) fail(src, node, 'Use a literal dynamic import or import.meta.glob for a group of modules.', 'BF2005');
            gateSpec(src, node, spec);
            break;
        }
        case 'MetaProperty':
            if (node.meta.name === 'import') gateMeta(src, node, parent, grandparent);
            break;
        case 'TSImportEqualsDeclaration':
        case 'TSModuleDeclaration':
            fail(src, node, 'Use ES module imports and exported types. Ambient module and global declarations are unavailable.', 'BF2006');
            break;
        case 'CallExpression':
            if (node.callee.type === 'Identifier' && node.callee.name === 'require') fail(src, node, 'Use an ES module import in app code.');
            break;
    }
}

function usesAwait(node: Node) {
    return node.type === 'AwaitExpression' || (node.type === 'ForOfStatement' && node.await);
}

function walk(src: Source, node: Node, parent?: Node, grandparent?: Node, moduleScope = true): void {
    checkNode(src, node, parent, grandparent);
    if (moduleScope && usesAwait(node)) {
        src.topLevelAwait ??= atNode(src, node, 'Top-level await is unsupported in app code. Move it into an async function or handler.');
    }
    for (const [key, child] of Object.entries(node)) {
        if (!child || typeof child !== 'object') continue;
        // A computed method name is evaluated in the enclosing scope.
        const childModuleScope = moduleScope && !(key === 'body' && 'async' in node && node.async);
        for (const value of Array.isArray(child) ? child : [child]) {
            if (value && typeof value.type === 'string') walk(src, value as Node, node, parent, childModuleScope);
        }
    }
}

function checkDeclaration(src: Source, statements: Node[]): void {
    for (const statement of statements) {
        if (statement.type === 'ImportDeclaration' && statement.importKind === 'type') continue;
        if (statement.type === 'ExportNamedDeclaration') {
            if (statement.exportKind === 'type') continue;
            const kind = statement.declaration?.type;
            if (kind === 'TSInterfaceDeclaration' || kind === 'TSTypeAliasDeclaration') continue;
        }
        fail(src, statement, 'Declaration files may import types and export interfaces or types only.', 'BF2006');
    }
}

function checkFile(src: Source, code: string): void {
    try {
        const ast = parse(code, {
            sourceType: 'module', attachComment: false, createImportExpressions: true,
            plugins: src.file.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'],
        });
        if (src.file.endsWith('.d.ts')) checkDeclaration(src, ast.program.body);
        for (const comment of ast.comments ?? []) {
            if (TS.some((x) => comment.value.includes(x))) {
                throw new ProjectError({ ...problem(src.file, 'Remove compiler overrides or source map references from project files.', 'BF2006'), line: comment.loc?.start.line || 1 });
            }
        }
        walk(src, ast.program);
    } catch (error) {
        if (error instanceof ProjectError) throw error;
        const loc = (error as { loc?: { line?: number; column?: number } }).loc;
        throw new ProjectError({ ...problem(src.file, 'Invalid TypeScript or JSX syntax.'), line: loc?.line || 1, col: (loc?.column ?? 0) + 1 });
    }
}

export function checkSources(project: Project): Map<string, Diagnostic> {
    const topLevelAwait = new Map<string, Diagnostic>();
    for (const [file, text] of Object.entries(project.files)) {
        if (!file.endsWith('.tsx') && !file.endsWith('.ts')) continue;
        const src: Source = { project, file };
        checkFile(src, text);
        if (src.topLevelAwait) topLevelAwait.set(file, src.topLevelAwait);
    }
    return topLevelAwait;
}
