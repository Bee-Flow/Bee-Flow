/** Spawn only Bee Flow's compiler in a fresh directory, without a project dev server. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { envInt } from '../../utils/envNumber.mts';
import { homeOf } from '../../shared/appCode/build.mjs';
import { assetMedia } from './projectFiles.mts';
import { buildMemoryMb, buildMs, isRelativeFilePath } from './typecheck.mts';
import { inPool, ISOLATION_CODE, ISOLATION_MESSAGE, runCompiler, type RunResult } from './compilerProcess.mts';
import { projectToolchain } from './compilerToolchain.mts';
import { problem, type Files, type Project, type Styles, type StyleInput, type StyleOutput, type ViteInput, type ViteOutput } from './compiler/project.mts';

export function outputLimit(): number {
    return envInt('STUDIO_APP_CODE_BUILD_OUTPUT_BYTES', 32 * 1024 * 1024, { min: 1 });
}

const WORKER = path.join(import.meta.dirname, 'compiler/worker.mts');
const PROTOCOL_MAX = 128 * 1024 * 1024;
type Task = StyleInput | ViteInput;
type Result = StyleOutput | ViteOutput;
type Failure = { diagnostics: ReturnType<typeof problem>[] };

/** Vite's native glob transform reads file names only. Contents are supplied by the plugin. */
async function stageGlobNames(dir: string, files: Files): Promise<void> {
    await mkdir(path.join(dir, 'app'));
    if (!Object.entries(files).some(([file, text]) => (file.endsWith('.ts') || file.endsWith('.tsx')) && text.includes('glob'))) return;
    for (const file of Object.keys(files)) {
        if (!isRelativeFilePath(file)) throw new Error('Invalid project path.');
        if (file.endsWith('.d.ts')) continue;
        const dest = path.join(dir, homeOf(file) ? '' : 'app', file);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, '', { flag: 'wx', mode: 0o600 });
    }
}

export function nodeOptions(dir: string, roots: string[], worker = WORKER): string[] {
    const args = ['--no-warnings', '--permission', '--disallow-code-generation-from-strings'];
    if (worker === WORKER) args.push('--allow-addons');
    // On Linux the kernel applies the precise allow-list, including Vite's native modules.
    // Vite also probes the existence of optional host files such as the WSL marker.
    if (process.platform === 'linux') args.push('--allow-fs-read=*', '--openssl-config=/dev/null');
    else for (const root of [dir, ...roots]) args.push(`--allow-fs-read=${root}`);
    args.push(worker);
    return args;
}

const failure = (message: string, code: string): Failure => ({ diagnostics: [problem('', message, code)] });
const unavailable = () => failure('The Studio compiler is unavailable. Check its installation and retry.', 'BF2000');

function decode(result: RunResult): Result | Failure {
    if (result.isolationFailed) return failure(ISOLATION_MESSAGE, ISOLATION_CODE);
    if (result.stopped === 'timeout') return failure(`The compiler was stopped after ${buildMs()} ms (STUDIO_APP_CODE_BUILD_MS).`, 'BF2003');
    if (result.stopped === 'memory') return failure(`The compiler exceeded ${buildMemoryMb()} MB (STUDIO_APP_CODE_BUILD_MEMORY_MB).`, 'BF2004');
    if (result.truncated) return failure('The compiler produced too much output. Reduce the size of the project.', 'BF2007');
    if (result.exitCode !== 0) return unavailable();
    const out = JSON.parse(result.output) as Result;
    return Array.isArray(out.diagnostics) ? out : unavailable();
}

async function compile(task: Task): Promise<Result | Failure> {
    return inPool(async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'bf-vite-'));
        try {
            if (task.kind === 'vite') await stageGlobNames(dir, task.files);
            const { readRoots } = projectToolchain(task.packages);
            const result = await runCompiler(process.execPath, dir, nodeOptions(dir, readRoots), {
                input: JSON.stringify(task), ms: buildMs(), memoryMb: buildMemoryMb(), readRoots, maxOutput: PROTOCOL_MAX,
            });
            return decode(result);
        } catch {
            return unavailable();
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
}

export async function buildStyles(project: Project): Promise<StyleOutput | Failure> {
    const names = Object.keys(project.files).filter((name) => name.endsWith('.css') || assetMedia(name));
    if (!names.some((name) => name.endsWith('.css'))) return { styles: {}, diagnostics: [] };
    const files = Object.fromEntries(names.map((name) => [name, project.files[name]]));
    const out = await compile({ ...project, files, kind: 'style' });
    return 'styles' in out && !('chunks' in out) ? out : { diagnostics: out.diagnostics };
}

export async function buildVite(input: Omit<ViteInput, 'kind'>): Promise<ViteOutput | Failure> {
    const out = await compile({ ...input, kind: 'vite' });
    return 'chunks' in out ? out : { diagnostics: out.diagnostics };
}

const PROJECT_TYPES = `
interface ImportMeta {
    readonly env: { readonly MODE: 'production'; readonly PROD: true; readonly DEV: false; readonly SSR: false; readonly BASE_URL: string };
    glob<M = unknown>(pattern: string | string[], options?: { eager?: false; import?: string; caseSensitive?: boolean }): Record<string, () => Promise<M>>;
    glob<M = unknown>(pattern: string | string[], options: { eager: true; import?: string; caseSensitive?: boolean }): Record<string, M>;
}
`;

/** Exact declarations per file, never a wildcard that would also type a missing import. */
function declaration(file: string, styles: Styles): string {
    if (assetMedia(file)) return 'declare const url: string; export default url;';
    if (!file.endsWith('.module.css')) return 'export {};';
    const keys = Object.keys(styles[file].classes).sort().map((key) => `readonly ${JSON.stringify(key)}: string`);
    return `declare const classes: { ${keys.join('; ')} }; export default classes;`;
}

export function projectTypes(project: Project, styles: Styles, env: string, check: string): Files {
    const files: Files = {};
    for (const file of Object.keys(project.files).sort()) {
        if (assetMedia(file) || file.endsWith('.css')) {
            const dot = file.lastIndexOf('.');
            const generated = `${file.slice(0, dot)}.d${file.slice(dot)}.ts`;
            files[generated] = declaration(file, styles);
        } else files[file] = project.files[file];
    }
    files['beeflow-env.d.ts'] = env + PROJECT_TYPES;
    files['__check.ts'] = check;
    return files;
}
