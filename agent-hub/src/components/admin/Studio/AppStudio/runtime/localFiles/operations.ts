import type { ClientStepEnv } from '../actionRunner/clientSteps';
import type { BrowserStepModule } from '../actionRunner/browserSteps';
import type { RunStep } from '../actionRunner/core';
import { SEQ_ABORT } from '../actionRunner/core';
import { readActionBinding } from '../actionRunner/actionBinding';
import type { BindingInput } from '../resolveBinding.types';
import { standaloneUi } from '../uiState';
import { readPlan, readTemplates } from './regions';
import { workspace } from './workspace';
import type { FileQueue } from './queue';
import { LocalFileError } from './types';
import type { FileItem } from './types';
import { failureText } from './messages';
import type { Source } from './archive';

interface Request {
    step: RunStep;
    queue: FileQueue;
    ctx: ClientStepEnv['ctx'];
    read: (binding: unknown) => Promise<unknown>;
}

async function consent({ ctx }: Request, message: string) {
    const title = ctx.tr('studio_files.confirm', 'Confirm file operation');
    const ask = ctx.live.current.confirm;
    const ok = await ask?.({ kind: 'confirm', title, message });
    if (!ok) throw SEQ_ABORT;
}

async function options({ step, read }: Request, process: 'review' | 'ocr') {
    return readPlan({ ...step, process, terms: await read(step.terms), regions: await read(step.regions) });
}

async function batch(req: Request) {
    const { queue, step, read, ctx } = req;
    switch (step.operation) {
        case 'cancel': queue.cancel(); break;
        case 'retry': await queue.resume('failed'); break;
        case 'resume': await queue.resume('cancelled'); break;
        case 'clear':
            await consent(req, ctx.tr('studio_files.clear_warning', 'Remove all files, edits and approvals from this session? Your originals stay on your device.'));
            queue.clear();
            break;
        case 'select': {
            const index = await read(step.index);
            if (typeof index !== 'number' || !Number.isInteger(index)) throw new TypeError('index');
            queue.select(index);
            break;
        }
        default: await queue.process(await options(req, step.operation === 'ocr' ? 'ocr' : 'review'));
    }
    return queue.snapshot().summary;
}

function selected(queue: FileQueue) {
    const item = queue.snapshot().selected;
    if (!item) throw new LocalFileError('expired');
    return item;
}

async function readSelected(req: Request, item: FileItem, ocr: boolean) {
    const { queue, ctx } = req;
    const plan = await options(req, ocr ? 'ocr' : 'review');
    const refresh = !ocr || !item.pages.length || item.plan.language !== plan.language
        || item.plan.scanMode !== plan.scanMode || item.pages.some(p => p.ocr === 'unavailable');
    if (refresh && item.pages.length) {
        await consent(req, ctx.tr('studio_files.again', 'Run detection again? This clears edits and approval for this file.'));
    }
    if (item !== selected(queue)) throw new LocalFileError('expired');
    if (refresh) await queue.process(plan, item.id);
    const current = selected(queue);
    if (item.id !== current.id || !current.pages.length) throw new LocalFileError(current.error || 'expired');
    return current;
}

async function recognize(req: Request, item: FileItem) {
    const { step, queue, ctx } = req;
    const ocr = step.kind === 'pdf_ocr';
    const current = await readSelected(req, item, ocr);
    if (current !== selected(queue)) throw new LocalFileError('expired');
    const summary = queue.snapshot().summary.selected;
    if (!ocr) return { ...summary, regions: current.pages.flatMap((p, i) => p.regions.map(r => ({ ...r, page: i + 1 }))) };
    if (step.shareText !== true || !step.resultVar) return summary;
    if (current.pages.some(page => page.ocr === 'unavailable')) throw new LocalFileError('ocr');
    await consent(req, ctx.tr('studio_files.share_warning', 'Share the recognized text and positions with this app? Later actions may send them to the server. The original file stays on this device.'));
    if (current !== selected(queue)) throw new LocalFileError('expired');
    return { ...summary, pages: current.pages.map((p, i) => ({ page: i + 1, words: p.words })) };
}

async function redact(req: Request, item: FileItem) {
    const { step, read, queue } = req;
    if (step.regions != null) {
        const regions = readTemplates(await read(step.regions));
        return { added: queue.apply(item, regions), ...queue.snapshot().summary.selected };
    }
    const { localSources, buildDownload } = await import('./archive');
    if (selected(queue) !== item) throw new LocalFileError('expired');
    return queue.produce(signal => buildDownload(localSources([item]), signal));
}

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

async function attachments(req: Request, source: unknown): Promise<Source[]> {
    const { fetchFileBlob } = await import('../components/fileLoading');
    const appId = req.ctx.appId;
    if (!appId) throw new LocalFileError('expired');
    const items = Array.isArray(source) ? source : [source];
    return items.map(value => {
        if (!isObject(value) || typeof value.fileId !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(value.fileId)) throw new TypeError('source');
        const descriptor = { fileId: value.fileId, name: typeof value.name === 'string' ? value.name : undefined };
        return {
            size: typeof value.size === 'number' && value.size > 0 ? value.size : undefined,
            load: () => fetchFileBlob(descriptor, appId),
        };
    });
}

async function sources(req: Request, source: unknown) {
    if (req.step.source != null) return { list: await attachments(req, source) };
    const originals = req.step.include === 'originals';
    const { items } = req.queue.snapshot();
    if (originals) await consent(req, req.ctx.tr('studio_files.originals_warning', 'Download original files? These may include private data and have not been redacted.'));
    const { localSources } = await import('./archive');
    return { list: localSources(items, originals), items };
}

async function download(req: Request) {
    const { step, read, queue } = req;
    const { saveDownload, buildDownload } = await import('./archive');
    const source = await read(step.source);
    const zip = step.kind === 'zip_files';
    if (!zip && isObject(source) && source.kind === 'local_file' && typeof source.id === 'string') {
        saveDownload(queue.take(source.id));
        return { downloaded: 1 };
    }
    const fileName = await read(step.fileName);
    const { list, items } = await sources(req, source);
    if (items && queue.snapshot().items !== items) throw new LocalFileError('expired');
    const name = zip || list.length > 1 ? String(fileName || 'documents') : undefined;
    const handle = await queue.produce(signal => buildDownload(list, signal, name));
    if (zip) return { ...handle, count: list.length };
    saveDownload(queue.take(handle.id));
    return { downloaded: list.length };
}

function execute(req: Request) {
    switch (req.step.kind) {
        case 'batch_process': return batch(req);
        case 'pdf_ocr':
        case 'pdf_detect_regions': return recognize(req, selected(req.queue));
        case 'pdf_redact_regions': return redact(req, selected(req.queue));
        case 'zip_files':
        case 'download_files': return download(req);
        default: throw new TypeError('step');
    }
}

export const runFileStep: BrowserStepModule['run'] = async (env, step, state) => {
    try {
        const result = await execute({
            step, ctx: env.ctx, queue: workspace(env.ctx.ui ?? standaloneUi, step.workspace),
            read: b => b == null ? Promise.resolve(undefined) : readActionBinding(env, b as BindingInput, state),
        });
        state.lastResult = result;
        if (typeof step.resultVar === 'string' && step.resultVar) {
            state.vars = { ...state.vars, [step.resultVar]: result };
            env.ctx.setVar(step.resultVar, result);
        }
    } catch (error) {
        if (error === SEQ_ABORT) throw error;
        throw new Error(failureText(env.ctx.tr, error));
    }
};
