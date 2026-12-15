import { LocalFileError } from './types';
import type { FileItem, Limits, Plan, QueueState, QueueSummary, ReadFile, Region, Template } from './types';
import { selectFiles } from './intake';
import { summarize } from './summary';
import { templateRegions, uniqueRegions } from './regions';

const initialState = (): QueueState => ({ items: [], summary: summarize([]), template: [] });

/** A single serial consumer per queue. No upload, database or detached job.
 * A cancelled read never commits its progress or its final result, even if a
 * decoder finishes after the visitor has moved on. */
export class FileQueue {
    private state = initialState();
    private sequence = 0;
    private readonly listeners = new Set<() => void>();
    private active?: { id: string; abort: AbortController };
    private pending?: Promise<void>;
    private revision = 0;
    private artifact?: { id: string; blob: Blob; name: string };
    private exports = new Set<AbortController>();

    constructor(
        private readonly read: ReadFile,
        private readonly publish: (summary: QueueSummary) => void = () => undefined,
        private readonly onIdle: () => void = () => undefined,
    ) {}

    snapshot = () => this.state;
    subscribe = (fn: () => void) => {
        this.listeners.add(fn);
        return () => { this.listeners.delete(fn); };
    };

    private emit(items: readonly FileItem[], selectedId = this.state.selected?.id, template = this.state.template) {
        const selected = items.find(item => item.id === selectedId) ?? items[0];
        const summary = summarize(items, selected);
        this.state = { items, selected, template, summary };
        this.publish(summary);
        for (const fn of this.listeners) fn();
    }

    private invalidate() {
        this.revision++;
        this.artifact = undefined;
        for (const controller of this.exports) controller.abort();
        this.exports.clear();
    }

    private patch(id: string, changes: Partial<FileItem>) {
        const items = this.state.items.map(item => item.id === id ? { ...item, ...changes } : item);
        // Progress changes the row only. Avoid notifying every formula in the app on each OCR update.
        if (changes.stage === undefined && changes.progress !== undefined) {
            const selected = this.state.selected?.id === id ? items.find(f => f.id === id) : this.state.selected;
            this.state = { ...this.state, items, selected };
            for (const fn of this.listeners) fn();
            return;
        }
        this.emit(items);
    }

    nextReady() {
        const { items, selected } = this.state;
        const index = selected ? items.indexOf(selected) : -1;
        const next = items.findIndex((f, i) => i > index && f.stage === 'ready');
        return next < 0 ? items.findIndex(f => f.stage === 'ready') : next;
    }

    select(index: number) {
        const item = this.state.items[index];
        if (!item) throw new RangeError('position');
        this.emit(this.state.items, item.id);
    }

    add(files: readonly File[], limits: Limits, plan: Plan) {
        const { accepted, skipped } = selectFiles(this.state.items.map(item => item.file), files, limits);
        if (accepted.length) {
            this.invalidate();
            const items = accepted.map((file): FileItem => ({
                file, plan, id: 'item-' + (++this.sequence), progress: 0, pages: [],
                stage: plan.process === 'collect' ? 'collected' : 'queued',
            }));
            this.emit([...this.state.items, ...items]);
            if (plan.process !== 'collect') void this.run();
        }
        return { skipped, added: accepted.length };
    }

    remove(id: string) {
        const { items, selected } = this.state;
        const index = items.findIndex(item => item.id === id);
        if (index < 0) return;
        this.invalidate();
        if (this.active?.id === id) this.active.abort.abort();
        const rest = items.filter(item => item.id !== id);
        const adjacent = rest[Math.min(index, rest.length - 1)];
        this.emit(rest, selected?.id === id ? adjacent?.id : selected?.id);
    }

    clear() {
        this.active?.abort.abort();
        this.invalidate();
        this.emit([], undefined, []);
    }

    cancel(id?: string) {
        if (!id || id === this.active?.id) this.active?.abort.abort();
        this.emit(this.state.items.map(item => {
            if (id && item.id !== id) return item;
            if (item.stage !== 'processing' && item.stage !== 'queued') return item;
            return { ...item, stage: 'cancelled', progress: 0 };
        }));
    }

    async resume(stage: 'failed' | 'cancelled', id?: string) {
        this.emit(this.state.items.map(item => {
            if (item.stage !== stage || (id && id !== item.id)) return item;
            return { ...item, stage: 'queued', error: undefined, progress: 0 };
        }));
        await this.run();
    }

    async process(plan: Plan, id?: string) {
        if (id && !this.state.items.some(item => item.id === id)) throw new LocalFileError('expired');
        if (id && this.active?.id === id) this.active.abort.abort();
        this.emit(this.state.items.map(item => {
            if (id ? id !== item.id : item.stage !== 'collected') return item;
            this.invalidate();
            return { ...item, plan, pages: [], error: undefined, stage: 'queued', progress: 0 };
        }));
        await this.run();
    }

    /** Re-check after the await: another picker may have appended work between
     * the last read completing and the pending promise being released. */
    async run(): Promise<void> {
        do {
            if (!this.pending) this.pending = this.drain().finally(() => { this.pending = undefined; this.onIdle(); });
            await this.pending;
        } while (this.state.items.some(item => item.stage === 'queued'));
    }

    private async drain() {
        for (;;) {
            const item = this.state.items.find(f => f.stage === 'queued');
            if (!item) return;
            const abort = new AbortController();
            this.active = { id: item.id, abort };
            this.patch(item.id, { stage: 'processing', progress: 0 });
            await this.readOne(item, abort.signal);
            this.active = undefined;
        }
    }

    private async readOne(item: FileItem, signal: AbortSignal) {
        let last = 0;
        const progress = (fraction: number) => {
            const next = Math.floor(fraction * 100);
            if (signal.aborted || next < last + 2 || next >= 100) return;
            last = next;
            this.patch(item.id, { progress: next });
        };
        try {
            const pages = await this.read(item.file, item.plan, signal, progress);
            if (!signal.aborted) this.patch(item.id, { pages, stage: 'ready', progress: 100 });
        } catch (e) {
            const error = e instanceof LocalFileError ? e.reason : 'invalid';
            if (!signal.aborted) this.patch(item.id, { stage: 'failed', error, progress: 0 });
        }
    }

    /** Work against a concrete revision. A stale event from an unmounted
     * editor must not change a newly selected document. */
    edit(item: FileItem, pageIndex: number, regions: readonly Region[]) {
        const page = item.pages[pageIndex];
        if (!page || this.state.selected !== item) throw new LocalFileError('expired');
        if (regions.length > 2000) throw new LocalFileError('large');
        const fixed = page.regions.filter(r => r.kind === 'cover');
        const next = uniqueRegions([...fixed, ...regions.filter(r => r.kind !== 'cover')]);
        this.invalidate();
        const pages = item.pages.map((p, index) => index === pageIndex ? { ...p, regions: next, approved: false } : p);
        this.patch(item.id, { pages, stage: 'ready' });
    }

    apply(item: FileItem, templates: Template[]) {
        if (this.state.selected !== item || !item.pages.length) throw new LocalFileError('expired');
        let added = 0;
        const pages = item.pages.map((page, index) => {
            const matches = templateRegions(templates, index + 1, page.words);
            const regions = uniqueRegions([...page.regions, ...matches]);
            if (regions.length > 2000) throw new LocalFileError('large');
            if (regions.length === page.regions.length) return page;
            added += regions.length - page.regions.length;
            return { ...page, regions, approved: false };
        });
        if (added) {
            this.invalidate();
            this.patch(item.id, { pages, stage: 'ready' });
        }
        return added;
    }

    saveTemplate(regions: readonly Region[]) {
        const template = regions.filter(r => r.kind === 'manual').map(({ x, y, width, height }) => ({ x, y, width, height }));
        this.emit(this.state.items, this.state.selected?.id, template);
    }

    approvePage(item: FileItem, pageIndex: number) {
        if (this.state.selected !== item || !item.pages[pageIndex] || item.stage !== 'ready') throw new LocalFileError('expired');
        const pages = item.pages.map((p, i) => i === pageIndex ? { ...p, approved: true } : p);
        const final = pages.every(p => p.approved);
        if (final && !pages.some(p => p.regions.length)) throw new LocalFileError('invalid');
        this.invalidate();
        this.patch(item.id, { pages, stage: final ? 'approved' : 'ready' });
        return pages.findIndex(p => !p.approved);
    }

    reopen(item: FileItem) {
        if (this.state.selected !== item || item.stage !== 'approved') return;
        this.invalidate();
        this.patch(item.id, { stage: 'ready', pages: item.pages.map(p => ({ ...p, approved: false })) });
    }

    /** Never store the Blob on the scope. Handles are valid only in the
     * originating workspace and expire at the next edit, removal or export. */
    async produce(build: (signal: AbortSignal) => Promise<{ blob: Blob; name: string }>) {
        this.invalidate();
        const ctrl = new AbortController();
        const stamp = this.revision;
        this.exports.add(ctrl);
        try {
            const output = await build(ctrl.signal);
            if (stamp !== this.revision || ctrl.signal.aborted) throw new LocalFileError('expired');
            const id = crypto.randomUUID();
            this.artifact = { ...output, id };
            return { kind: 'local_file', id, size: output.blob.size };
        } finally {
            this.exports.delete(ctrl);
        }
    }

    take(id: string) {
        if (!this.artifact || this.artifact.id !== id) throw new LocalFileError('expired');
        return this.artifact;
    }
}
