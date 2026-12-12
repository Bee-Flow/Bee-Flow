/**
 * TypeScript for the code of an action's `code` step (componentSpecs/steps/code.js, `language: "ts"`):
 * the ONE compile path of step code, which the row step with code of the query editor takes later.
 *
 *   compileStepCode({ language, source })   -> { ok: true, js } | { ok: false, diagnostics }
 *   stepCodeSyntax(source)                  sync: the JavaScript of TypeScript source, or its syntax error
 *
 * The step's source is a script that declares `function main(inputs, ctx)`. A type check by the
 * TypeScript 7 the server ships (typecheck.mts: the same fixed strict config, the same child process
 * and pool, the same limits as the builds of app code) runs first over exactly two files besides the
 * source: the declaration of `ctx`, which holds only `log`, and a check that `main` has the shape the
 * sandbox calls. The JavaScript then comes from esbuild's transform, which strips the types and
 * changes nothing else, and goes into the same isolate as plain JavaScript does: the sandbox, its
 * limits and its bridges are what they were, and the TypeScript has no way to ask for more `ctx`.
 * A type error is a diagnostic with its TS code and the line of the source.
 */

import { createRequire } from 'node:module';
import { DIAGNOSTICS_MAX, typecheckFiles, type TypeDiagnostic } from './typecheck.mts';

const nodeRequire = createRequire(import.meta.url);

export type StepLanguage = 'js' | 'ts';
export const STEP_FILE = 'step.ts';
const ENV_FILE = 'beeflow-step-env.d.ts';
const CHECK_FILE = '__check.ts';

/** What `ctx` is in the sandbox of a step: a log, nothing else. */
const ENV_SOURCE = [
    'interface StepContext { log(...values: unknown[]): void }',
    '',
].join('\n');
const CHECK_SOURCE = 'export const _main: (inputs: any, ctx: StepContext) => unknown = main;\n';

export interface StepDiagnostic { line: number; col: number; code: string; message: string }
export type StepCompile = { ok: true; js: string } | { ok: false; diagnostics: StepDiagnostic[] };

export const stepLanguageOf = (step: { language?: unknown }): StepLanguage => (step.language === 'ts' ? 'ts' : 'js');

type Esbuild = {
    transformSync: (code: string, options: Record<string, unknown>) => { code: string };
};

function transform(source: string): { js: string } | { error: StepDiagnostic } {
    const esbuild = nodeRequire('esbuild') as Esbuild;
    try {
        return { js: esbuild.transformSync(source, { loader: 'ts', target: 'es2020', sourcefile: STEP_FILE, logLevel: 'silent' }).code };
    } catch (e) {
        const first = (e as { errors?: Array<{ text?: string; location?: { line?: number; column?: number } | null }> }).errors?.[0];
        return { error: { line: first?.location?.line ?? 0, col: (first?.location?.column ?? 0) + 1, code: 'BF2001', message: String(first?.text ?? (e as Error).message).slice(0, 600) } };
    }
}

/** The JavaScript of TypeScript source without checking types: for the validator, which cannot wait for a compiler. */
export function stepCodeSyntax(source: string): { js: string } | { error: StepDiagnostic } {
    return transform(source);
}

function fromTypeDiagnostic(d: TypeDiagnostic, sourceLines: number): StepDiagnostic {
    // A problem the check file reports (no `main`, or a `main` of another shape) is a problem of the source: line 1.
    const own = d.file === STEP_FILE;
    if (!own && (d.code === 'TS2304' || d.code === 'TS2552')) return { line: Math.min(1, sourceLines), col: 1, code: d.code, message: 'The code must declare function main(inputs, ctx).' };
    return { line: own ? d.line : Math.min(1, sourceLines), col: own ? d.col : 1, code: d.code, message: d.message };
}

/** Check and compile the source of a step. Never throws for code that does not compile. */
export async function compileStepCode(input: { language: StepLanguage; source: string }): Promise<StepCompile> {
    if (input.language !== 'ts') return { ok: true, js: input.source };
    const compiled = transform(input.source);
    if ('error' in compiled) return { ok: false, diagnostics: [compiled.error] };
    const typed = await typecheckFiles(
        { [STEP_FILE]: input.source, [ENV_FILE]: ENV_SOURCE, [CHECK_FILE]: CHECK_SOURCE },
        [STEP_FILE, ENV_FILE, CHECK_FILE],
    );
    if (!typed.ok) {
        const lines = input.source.split('\n').length;
        const found = typed.diagnostics.slice(0, DIAGNOSTICS_MAX).map((d) => fromTypeDiagnostic(d, lines));
        if (found.length) return { ok: false, diagnostics: found };
        return { ok: false, diagnostics: [{ line: 0, col: 0, code: typed.errorCode === 'timeout' ? 'BF3001' : typed.errorCode === 'memory' ? 'BF3002' : 'BF3000', message: typed.error ?? 'The type check did not run.' }] };
    }
    return { ok: true, js: compiled.js };
}

/** A diagnostic as one sentence a person reads: "TS2322 at line 3: …". */
export function diagnosticSentence(d: StepDiagnostic): string {
    return `${d.code}${d.line > 0 ? ` at line ${d.line}` : ''}: ${d.message}`;
}
