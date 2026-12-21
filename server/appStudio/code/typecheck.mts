/**
 * The type check of app code: TypeScript 7, the compiler the server ships (`typescript` in the
 * server's dependencies), run as a child process from a small pool (./compilerProcess.mts). There is no other
 * TypeScript in this path: when the native compiler is not there, the check says so and does
 * not run.
 *
 *   await typecheckReactBlock({ source, inputs, events, dataModel })
 *     -> { ok, diagnostics: [{ file, line, col, code, source, message }], error?, errorCode?, ms, toolchain }
 *
 * One check:
 *   1. Prescan: a triple-slash directive (`/// <reference …>`) is refused before anything runs
 *      (tsc follows one even outside an explicit file list).
 *   2. A fresh directory with exactly the files of the check: the block (`block.tsx`), its
 *      types (`beeflow-env.d.ts`, ./envTypes.mts) and `__check.tsx`, which says the default
 *      export must take BlockProps (a component written against other props fails the check).
 *   3. tsc with a fixed strict tsconfig: `types: []`, `typeRoots: []`, the files above, and
 *      React's types only from the packages the server pins (@types/react, @types/react-dom),
 *      named path by path. The process gets no environment of the server, only GOMAXPROCS and
 *      GOMEMLIMIT.
 *   4. tsc lists every file it read (`--listFiles`); a check that read a file outside its
 *      directory, the pinned type packages and the compiler's own lib files is refused and its
 *      output dropped, so nothing of such a file reaches the caller. The list comes last, so an
 *      output cut short (over 2 MB), a list that lacks the check's own files, or an error exit
 *      without an error line (a crash) is a failed check too: no diagnostics, nothing cached.
 *
 * Limits (env, read on every check; 0 = no limit):
 *   STUDIO_APP_CODE_BUILD_MS           30000  the process is killed after this long
 *   STUDIO_APP_CODE_BUILD_MEMORY_MB    1024   the process is killed when its resident memory
 *                                             (peak, /proc/<pid>/status VmHWM) passes this
 *   STUDIO_APP_CODE_BUILD_CONCURRENCY  2      checks at once; the rest wait their turn
 * The memory limit is watched, not an rlimit: the native compiler (a Go program) needs about
 * 750 MB of address space just to start, so RLIMIT_AS cannot express a limit near what it
 * really uses (about 70 MB for a block), and RLIMIT_DATA makes it crash at start. The watch
 * reads /proc, so it works on Linux (the server image); elsewhere only the time limit holds.
 *
 * Outcomes are cached by the sha256 of the files and the toolchain; a time-out or a memory
 * stop is not cached.
 */

import { createHash } from 'node:crypto';
import { constants, existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { envInt } from '../../utils/envNumber.mts';
import { inPool, ISOLATION_MESSAGE, OUTPUT_MAX, runCompiler, type RunLimits } from './compilerProcess.mts';
import { reactBlockEnvTypes, type ReactBlockTypesInput } from './envTypes.mts';
import { IMPORT_REFUSED, refusedImports, unresolvedOutside } from './importGate.mts';

export { _poolState, buildConcurrency, inPool, peakResidentKb, runCompiler, type RunLimits, type RunResult } from './compilerProcess.mts';

const nodeRequire = createRequire(import.meta.url);

export interface TypeDiagnostic {
    file: string;
    line: number;
    col: number;
    code: string;
    source: 'typescript' | 'prescan';
    message: string;
}

export type TypecheckErrorCode = 'isolation' | 'timeout' | 'memory' | 'unavailable' | 'outside_read' | 'refused' | 'failed';

export interface TypecheckOutcome {
    ok: boolean;
    diagnostics: TypeDiagnostic[];
    error?: string;
    errorCode?: TypecheckErrorCode;
    ms: number;
    peakKb?: number;
    toolchain: string;
}

export const DIAGNOSTICS_MAX = 50;
const MESSAGE_MAX = 600;
const CACHE_MAX = 64;
export const BLOCK_FILE = 'block.tsx';
export const ENV_FILE = 'beeflow-env.d.ts';
export const CHECK_FILE = '__check.tsx';
const CHECK_SOURCE = "import Block from './block';\n// The block's default export must take the props the frame hands it (BlockProps).\nexport const _props: import('react').ComponentType<BlockProps> = Block;\n";

export function buildMs(): number { return envInt('STUDIO_APP_CODE_BUILD_MS', 30000, { min: 0 }); }
export function buildMemoryMb(): number { return envInt('STUDIO_APP_CODE_BUILD_MEMORY_MB', 1024, { min: 0 }); }

// ── The compiler ────────────────────────────────────────────────────

export interface Toolchain {
    exe: string;
    version: string;
    /** Directories tsc may read besides the check's own: its lib files and the pinned type packages. */
    readRoots: string[];
    /** Module name -> the declaration file it maps to. */
    paths: Record<string, string>;
}

function packageDir(name: string): string {
    return path.dirname(nodeRequire.resolve(`${name}/package.json`));
}

let resolved: Toolchain | null = null;
let exeOverride: string | null = null;

/** The native TypeScript 7 compiler and the type packages, or why they are not there. */
export function toolchain(): Toolchain | { error: string } {
    if (resolved && !exeOverride) return resolved;
    try {
        const version = String((JSON.parse(readFileSync(path.join(packageDir('typescript'), 'package.json'), 'utf8')) as { version?: unknown }).version || '');
        if (!version.startsWith('7.')) return { error: `The server has TypeScript ${version || '(unknown)'} where TypeScript 7 belongs; the type check did not run.` };
        const native = packageDir(`@typescript/typescript-${process.platform}-${process.arch}`);
        const exe = exeOverride || path.join(native, 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc');
        if (!existsSync(exe)) return { error: `TypeScript 7 is not installed on this server (no compiler at ${path.basename(path.dirname(path.dirname(exe)))}); the type check did not run.` };
        const react = packageDir('@types/react');
        const reactDom = packageDir('@types/react-dom');
        const tc: Toolchain = {
            exe,
            version,
            readRoots: [path.dirname(exe), react, reactDom, packageDir('csstype')],
            paths: {
                react: path.join(react, 'index.d.ts'),
                'react/jsx-runtime': path.join(react, 'jsx-runtime.d.ts'),
                'react/jsx-dev-runtime': path.join(react, 'jsx-dev-runtime.d.ts'),
                'react-dom': path.join(reactDom, 'index.d.ts'),
                'react-dom/client': path.join(reactDom, 'client.d.ts'),
            },
        };
        if (!exeOverride) resolved = tc;
        return tc;
    } catch {
        return { error: 'TypeScript 7 is not installed on this server. The type check did not run.' };
    }
}

export function toolchainName(): string {
    const tc = toolchain();
    return 'error' in tc ? 'typescript-unavailable' : `typescript-${tc.version}`;
}

// ── Output ──────────────────────────────────────────────────────────

const MARK = '): error TS';

/** One `file(line,col): error TSnnnn: message` line, or null. */
function parseDiagnosticLine(line: string): TypeDiagnostic | null {
    const mark = line.indexOf(MARK);
    if (mark < 0) return null;
    const open = line.lastIndexOf('(', mark);
    if (open < 0) return null;
    const [l, c] = line.slice(open + 1, mark).split(',').map((n) => Number.parseInt(n, 10));
    const rest = line.slice(mark + MARK.length);
    const colon = rest.indexOf(':');
    if (colon < 0) return null;
    return {
        file: line.slice(0, open),
        line: Number.isFinite(l) ? l : 0,
        col: Number.isFinite(c) ? c : 0,
        code: `TS${rest.slice(0, colon).trim()}`,
        source: 'typescript',
        message: rest.slice(colon + 1).trim().slice(0, MESSAGE_MAX),
    };
}

/** The diagnostics and the files tsc listed (`--listFiles`), from its plain output. */
export function parseCompilerOutput(output: string): { diagnostics: TypeDiagnostic[]; files: string[]; total: number } {
    const diagnostics: TypeDiagnostic[] = [];
    const files: string[] = [];
    let total = 0;
    let last: TypeDiagnostic | null = null;
    for (const raw of output.split('\n')) {
        const line = raw.replace(/\r$/, '');
        if (!line.trim()) continue;
        const d = parseDiagnosticLine(line);
        if (d) {
            total += 1;
            last = d;
            if (diagnostics.length < DIAGNOSTICS_MAX) diagnostics.push(d); else last = null;
            continue;
        }
        if (line.startsWith(' ') && last) { last.message = `${last.message} ${line.trim()}`.slice(0, MESSAGE_MAX); continue; }
        if (path.isAbsolute(line)) { files.push(line); last = null; }
    }
    return { diagnostics, files, total };
}

function inside(file: string, root: string): boolean {
    const rel = path.relative(root, file);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** The files tsc read that are none of the check's own and not under a read root. */
export function outsideReads(files: string[], dir: string, roots: string[]): string[] {
    return files.filter((f) => !inside(path.resolve(f), dir) && !roots.some((r) => inside(path.resolve(f), r)));
}

// ── Prescan ─────────────────────────────────────────────────────────

/** Triple-slash directives: refused, because tsc follows them past the file list. */
export function prescan(file: string, source: string): TypeDiagnostic[] {
    const found: TypeDiagnostic[] = [];
    const lines = source.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
        const text = lines[i].trimStart();
        if (!text.startsWith('///')) continue;
        if (!text.slice(3).trimStart().startsWith('<')) continue;
        found.push({ file, line: i + 1, col: lines[i].length - text.length + 1, code: 'BF1001', source: 'prescan', message: 'A triple-slash directive (/// <reference …>) is not allowed in app code: import from "react" instead.' });
    }
    return found;
}

// ── The check ───────────────────────────────────────────────────────

const cache = new Map<string, TypecheckOutcome>();

function remember(key: string, outcome: TypecheckOutcome): void {
    cache.set(key, outcome);
    if (cache.size > CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
}

function tsconfig(files: string[], tc: Toolchain, project: boolean): string {
    const paths: Record<string, string[]> = {};
    for (const [name, file] of Object.entries(tc.paths)) paths[name] = [file];
    return JSON.stringify({
        compilerOptions: {
            strict: true, noEmit: true, skipLibCheck: !project, isolatedModules: true,
            jsx: 'react-jsx', target: 'es2022', module: 'esnext', moduleResolution: 'bundler',
            lib: ['es2022', 'dom', 'dom.iterable'], types: [], typeRoots: [], paths,
            noUncheckedSideEffectImports: true, allowArbitraryExtensions: project,
            resolveJsonModule: project, allowImportingTsExtensions: project,
        },
        files,
    }, null, 2);
}

async function writeNew(file: string, content: string): Promise<void> {
    const fh = await open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW || 0), 0o600);
    try { await fh.writeFile(content); } finally { await fh.close(); }
}

function failed(errorCode: TypecheckErrorCode, error: string, ms: number, diagnostics: TypeDiagnostic[] = []): TypecheckOutcome {
    return { ok: false, diagnostics, error, errorCode, ms, toolchain: toolchainName() };
}

/** The sentence of a check that was stopped, naming the env value that set the limit. */
function stoppedSentence(why: 'timeout' | 'memory', limits: RunLimits): string {
    return why === 'timeout'
        ? `The type check was stopped after ${limits.ms} ms (STUDIO_APP_CODE_BUILD_MS). Nothing else checked the types.`
        : `The type check was stopped when it used more than ${limits.memoryMb} MB (STUDIO_APP_CODE_BUILD_MEMORY_MB). Nothing else checked the types.`;
}

/** A relative path of `/`-separated segments, none empty, `.` or `..`: it stays inside the check's directory. */
export function isRelativeFilePath(name: string): boolean {
    if (!name || name.startsWith('/') || name.includes('\\') || name.includes('\0') || path.isAbsolute(name)) return false;
    return name.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/** Extra modules a check may resolve (vendor declarations) and the directories that makes readable. */
/** What a folder in a compiler message may start after: a quote, a space or a bracket. */
const PATH_START = new Set(['"', "'", ' ', '(', '`']);

/**
 * A compiler message as the person reads it: a file of the code by its path inside the code, a
 * package by its name ("@types/react/jsx-runtime"), never a folder of the server (the check's
 * temporary folder, the install path, a node_modules root).
 */
export function withoutServerFolders(message: string, dir: string): string {
    let out = message.split(dir + path.sep).join('');
    const marker = `node_modules${path.sep}`;
    let at = out.indexOf(marker);
    while (at >= 0) {
        let start = at;
        while (start > 0 && !PATH_START.has(out[start - 1])) start -= 1;
        out = out.slice(0, start) + out.slice(at + marker.length);
        at = out.indexOf(marker, start);
    }
    return out;
}

export interface ExtraTypes { paths?: Record<string, string>; readRoots?: string[]; project?: boolean }

/** One pass over --listFiles also keeps complete-project checks linear for hundreds of files. */
function checkedEveryEntry(list: string[], entries: string[], dir: string): boolean {
    const read = new Set(list.map((f) => path.relative(dir, path.resolve(f)).split(path.sep).join('/')));
    return entries.every((name) => read.has(name));
}

// A diagnostic exit without a matching error is also a crash. Never cache its output.
function completedCheck(exitCode: number | null, errors: number): boolean {
    return exitCode === 0 || ((exitCode === 1 || exitCode === 2) && errors > 0);
}

/**
 * Type-check a set of files (relative path -> text) with the fixed config.
 * `entries` lists the files tsc is given, in order; every one is a key of `files`.
 */
export async function typecheckFiles(files: Record<string, string>, entries: string[], opts: { limits?: Partial<RunLimits>; extra?: ExtraTypes; modules?: readonly string[] } = {}): Promise<TypecheckOutcome> {
    const started = Date.now();
    const elapsed = () => Date.now() - started;
    const base = toolchain();
    if ('error' in base) return failed('unavailable', base.error, elapsed());
    const tc: Toolchain = { ...base, paths: { ...base.paths, ...(opts.extra?.paths || {}) }, readRoots: [...base.readRoots, ...(opts.extra?.readRoots || [])] };
    const project = opts.extra?.project === true;
    const sources = project ? Object.fromEntries(Object.entries(files).filter(([name]) => !name.endsWith('.json'))) : files;
    const pre = Object.entries(sources).flatMap(([name, text]) => prescan(name, text));
    if (pre.length) return failed('refused', 'The code has a triple-slash directive; the type check did not run.', elapsed(), pre);
    const modules = [...new Set([...Object.keys(tc.paths), ...(opts.modules ?? [])])];
    const imports = refusedImports(sources, modules);
    if (imports.length) return failed('refused', IMPORT_REFUSED, elapsed(), imports);
    const key = createHash('sha256').update(JSON.stringify([tc.version, tc.exe, tc.paths, tc.readRoots, project, entries, files])).digest('hex');
    const hit = cache.get(key);
    if (hit) return hit;

    const limits: RunLimits = { ms: buildMs(), memoryMb: buildMemoryMb(), ...opts.limits, readRoots: exeOverride ? undefined : tc.readRoots };
    return inPool(async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'bf-typecheck-'));
        try {
            for (const [name, text] of Object.entries(files)) {
                if (!isRelativeFilePath(name)) return failed('refused', `The file name ${JSON.stringify(name)} is not a path inside the code.`, elapsed());
                await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
                await writeNew(path.join(dir, name), text);
            }
            await writeNew(path.join(dir, 'tsconfig.json'), tsconfig(entries, tc, project));
            const run = await runCompiler(tc.exe, dir, ['-p', 'tsconfig.json', '--pretty', 'false', '--listFiles'], limits);
            if (run.isolationFailed) return failed('isolation', ISOLATION_MESSAGE, elapsed());
            if (run.stopped) return failed(run.stopped, stoppedSentence(run.stopped, limits), elapsed());
            // tsc prints its diagnostics first and the files it read last: an output cut short has
            // no complete list, so nothing of it can be shown.
            if (run.truncated) {
                return failed('failed', `The compiler printed more than ${OUTPUT_MAX} bytes; the type check was refused and its output dropped. Fix the first errors and check again.`, elapsed());
            }
            const parsed = parseCompilerOutput(run.output);
            // An import the scanner did not see: read outside the code (it exists) or not found (it does
            // not) gets one answer, the scanner's, without the compiler's output, whatever exists.
            if (outsideReads(parsed.files, dir, tc.readRoots).length || unresolvedOutside(run.output, dir, modules)) {
                return failed('refused', IMPORT_REFUSED, elapsed());
            }
            // A finished check lists every file it was given; without them the list (and with it the
            // outside-read check) is not there, so the output is not used.
            if (!checkedEveryEntry(parsed.files, entries, dir)) {
                return failed('failed', `The type check did not finish (exit ${run.exitCode}); its output was dropped.`, elapsed());
            }
            if (!completedCheck(run.exitCode, parsed.total)) {
                return failed('failed', `The type check did not finish (exit ${run.exitCode}).`, elapsed());
            }
            // The caller's files in the order it gave them: the block's own errors before those of the check file.
            const rank = (file: string) => { const i = entries.indexOf(file); return i < 0 ? entries.length : i; };
            // A message that names a file names it inside the code ("components/X/index.tsx"), never the check's temporary folder.
            const diagnostics = [...parsed.diagnostics].map((d) => ({ ...d, file: withoutServerFolders(d.file, dir), message: withoutServerFolders(d.message, dir) }))
                .sort((a, b) => rank(a.file) - rank(b.file) || a.line - b.line || a.col - b.col);
            const outcome: TypecheckOutcome = { ok: parsed.total === 0, diagnostics, ms: elapsed(), peakKb: run.peakKb, toolchain: toolchainName() };
            if (parsed.total > parsed.diagnostics.length) outcome.error = `${parsed.total} type errors; the first ${parsed.diagnostics.length} are listed.`;
            remember(key, outcome);
            return outcome;
        } catch {
            return failed('failed', 'The type checker could not prepare or read this project. Check for conflicting file and folder names.', elapsed());
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
}

export interface ReactBlockCheckInput extends ReactBlockTypesInput {
    source: string;
}

/** Type-check one react_block against the props its inputs, events and the data model give it. */
export async function typecheckReactBlock({ source, inputs, events, dataModel }: ReactBlockCheckInput): Promise<TypecheckOutcome> {
    const files = {
        [ENV_FILE]: reactBlockEnvTypes({ inputs, events, dataModel }),
        [BLOCK_FILE]: source,
        [CHECK_FILE]: CHECK_SOURCE,
    };
    return typecheckFiles(files, [BLOCK_FILE, ENV_FILE, CHECK_FILE]);
}

/** For tests: forget cached outcomes, and run another executable in place of the compiler (null: the real one). */
export function _resetTypecheck(exe: string | null = null): void {
    cache.clear();
    exeOverride = exe;
}
