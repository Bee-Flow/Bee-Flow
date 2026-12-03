/**
 * Inspect and edit jobs on an Office package, run in the document parse worker
 * pool (core/documents/documentParsePool.js) under OFFICE_EDIT_TIMEOUT_MS and
 * the pool's memory ceiling, so a crafted file can stall or exhaust one worker,
 * never the server.
 *
 *   const { result, output, changes } = await runOoxmlJob({ handler: 'xlsx.edit', buffer, args });
 *
 * A job names a handler from OOXML_HANDLERS: a module whose `run(pkg, args)`
 * gets the opened package (./package.mts) and returns { result, changed? }.
 * When `changed` is true the package is written back and `output` holds the new
 * bytes (null otherwise), with `changes` = pkg.changes(). `args` and `result`
 * cross a thread boundary: plain data only (structured clone). The handler
 * table is the whole list of what a worker can run; a job never carries a
 * module path. A format module adds one line to it.
 *
 * Failures come back as OfficeFileError (./errors.mts): the handler's own, or
 * 'timeout' (deadline), 'too_large' (memory ceiling), 'worker_failed',
 * 'invalid_job' (unknown handler). OFFICE_EDIT_TIMEOUT_MS=0 runs the job on the
 * calling thread with no deadline (tests, a debugging session).
 */
import { createRequire } from 'node:module';
import {
    officeError, officeErrorFromShape, officeErrorShape, OfficeFileError, toOfficeFileError, type OfficeErrorShape,
} from './errors.mts';
import { exceeds, officeEditLimits } from './limits.mts';
import { openPackage, type OoxmlPackage, type PackageChanges } from './package.mts';
import { fileTooLarge, type ReadLimits } from './packageReader.mts';

const nodeRequire = createRequire(import.meta.url);

export interface OoxmlHandlerOutcome {
    result: unknown;
    /** True when the handler changed the package and it is to be written back. */
    changed?: boolean;
}

export type OoxmlHandler = (pkg: OoxmlPackage, args: unknown) => OoxmlHandlerOutcome | Promise<OoxmlHandlerOutcome>;
export type OoxmlHandlerTable = Readonly<Record<string, () => Promise<{ run: OoxmlHandler }>>>;

/** Every job a worker can run, by name. */
export const OOXML_HANDLERS: OoxmlHandlerTable = Object.freeze({
    'package.probe': () => import('./probe.mts'),
    'package.signature': () => import('./signatureJob.mts'),
    'meta.inspect': () => import('./metaInspect.mts'),
    'meta.edit': () => import('./metaEdit.mts'),
    'docx.quotes': () => import('../preview/docxQuotes.mts'),
    'docx.inspect': () => import('./docx/inspect.mts'),
    'docx.edit': () => import('./docx/edit.mts'),
    'docx.selection': () => import('./docx/selectionJob.mts'),
    'pptx.inspect': () => import('./pptx/inspect.mts'),
    'pptx.edit': () => import('./pptx/edit.mts'),
    'pptx.hitmap': () => import('./pptx/hitMap.mts'),
    'pptx.selection': () => import('./pptx/selectionJob.mts'),
    'xlsx.inspect': () => import('./xlsx/inspect.mts'),
    'xlsx.edit': () => import('./xlsx/edit.mts'),
    'xlsx.grid': () => import('./xlsx/gridView.mts'),
    'xlsx.selection': () => import('./xlsx/selection.mts'),
    'xlsx.values': () => import('./xlsx/valuesJob.mts'),
    'media.pictures': () => import('../pagePictures/officeMedia.mts'),
});

export interface OoxmlJobRequest {
    handler: string;
    buffer: Buffer;
    args?: unknown;
}

/** What crosses to the worker: the request plus the caps read on the calling thread. */
export interface OoxmlWorkerJob extends OoxmlJobRequest {
    kind: 'ooxml';
    limits: ReadLimits;
}

export interface OoxmlJobResult<R = unknown> {
    result: R;
    /** The written package when the handler changed it, else null. */
    output: Buffer | null;
    changes: PackageChanges | null;
}

export type OoxmlWorkerReply = { ok: true; value: OoxmlJobResult } | { ok: false; error: OfficeErrorShape };

function asBuffer(bytes: Buffer | Uint8Array): Buffer {
    return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function handlerOf(table: OoxmlHandlerTable, name: string): () => Promise<{ run: OoxmlHandler }> {
    const load = Object.hasOwn(table, name) ? table[name] : undefined;
    if (!load) throw officeError('invalid_job', name);
    return load;
}

/** Open the package, run the handler, write the package back when it changed. On this thread. */
export async function runOoxmlJobInProcess(job: OoxmlJobRequest & { limits?: Partial<ReadLimits> }, table: OoxmlHandlerTable = OOXML_HANDLERS): Promise<OoxmlJobResult> {
    const load = handlerOf(table, job.handler);
    const pkg = await openPackage(asBuffer(job.buffer), { limits: job.limits });
    const { run } = await load();
    const outcome = await run(pkg, job.args);
    if (!outcome.changed) return { result: outcome.result, output: null, changes: null };
    return { result: outcome.result, output: await pkg.toBuffer(), changes: pkg.changes() };
}

/** The worker side: a reply that never throws. */
export async function runOoxmlJobMessage(job: OoxmlWorkerJob): Promise<OoxmlWorkerReply> {
    try {
        return { ok: true, value: await runOoxmlJobInProcess(job) };
    } catch (err) {
        return { ok: false, error: officeErrorShape(toOfficeFileError(err)) };
    }
}

function poolError(err: unknown): OfficeFileError {
    const kind = (err as { name?: unknown; kind?: unknown } | null)?.kind;
    if ((err as { name?: unknown } | null)?.name !== 'DocumentParseError') return toOfficeFileError(err);
    if (kind === 'timeout') return officeError('timeout');
    if (kind === 'memory') return new OfficeFileError('too_large', 'This file needs more memory than working on one file may use.', 'memory ceiling');
    return officeError('worker_failed', String((err as Error).message));
}

function fromReply(reply: unknown): OoxmlJobResult {
    if (!reply || typeof reply !== 'object') throw officeError('worker_failed', 'no reply');
    const r = reply as OoxmlWorkerReply;
    if (r.ok === false) throw officeErrorFromShape(r.error);
    if (r.ok !== true) throw officeError('worker_failed', 'no reply');
    const { result, output, changes } = r.value;
    return { result, output: output ? asBuffer(output) : null, changes };
}

export interface RunOoxmlJobDeps {
    /** The pool's runJobInWorker (injected in tests). */
    runJobInWorker?: (job: OoxmlWorkerJob, timeoutMs: number) => Promise<unknown>;
}

/**
 * Run a job in the parse worker pool under OFFICE_EDIT_TIMEOUT_MS. The file size
 * and the handler name are checked here first, so a refused job never costs a
 * copy to another thread.
 */
export async function runOoxmlJob(request: OoxmlJobRequest, deps: RunOoxmlJobDeps = {}): Promise<OoxmlJobResult> {
    const env = officeEditLimits();
    const limits: ReadLimits = { maxFileBytes: env.maxFileBytes, ...env.package };
    handlerOf(OOXML_HANDLERS, request.handler);
    if (exceeds(request.buffer.length, limits.maxFileBytes)) throw fileTooLarge(limits.maxFileBytes);
    if (env.timeoutMs === 0) return runOoxmlJobInProcess({ ...request, limits });
    const run = deps.runJobInWorker
        ?? (nodeRequire('../documentParsePool.js') as typeof import('../documentParsePool.js')).runJobInWorker as unknown as NonNullable<RunOoxmlJobDeps['runJobInWorker']>;
    let reply: unknown;
    try {
        reply = await run({ kind: 'ooxml', ...request, limits }, env.timeoutMs);
    } catch (err) {
        throw poolError(err);
    }
    return fromReply(reply);
}
