import { describe, expect, it, vi } from 'vitest';
import { UiStore } from '../uiState';
import { FileQueue } from './queue';
import { readPlan } from './regions';
import { clearWorkspaces, workspace } from './workspace';
import { readLimits } from './intake';
import type { Sheet } from './types';
import { approved } from './summary';

const plan = readPlan({ process: 'review' });
const limits = readLimits({ maxFiles: 500 });
const file = (id: number) => new File(['%PDF-'], 'private-' + id + '.pdf', { type: 'application/pdf', lastModified: 1 });
const box = { x: .1, y: .1, width: .3, height: .2, kind: 'manual' } as const;
const sheet = (): Sheet => ({ width: 400, height: 600, scan: false, words: [], ocr: 'none', approved: false, regions: [box] });

function pendingRead() {
    let finish!: (value: Sheet[]) => void;
    const promise = new Promise<Sheet[]>(resolve => { finish = resolve; });
    return { promise, resolve: finish };
}

describe('local file queues', () => {
    it('processes 500 inputs sequentially, reports skipped files and retries only failures', async () => {
        let active = 0, peak = 0, count = 0;
        const q = new FileQueue(async (source, _plan, _abort, progress) => {
            peak = Math.max(peak, ++active);
            count++;
            progress(.3);
            await Promise.resolve();
            active--;
            if (source.name === 'private-7.pdf' && count < 500) throw new Error('private');
            return [sheet()];
        });
        const files = Array.from({ length: 501 }, (_, i) => file(i));
        const result = q.add([new File([], 'a.json'), ...files, file(0)], limits, plan);
        expect(result).toEqual({ added: 500, skipped: { type: 1, excess: 1, duplicate: 1, size: 0 } });
        await q.run();
        expect(q.snapshot().summary).toMatchObject({ count: 500, ready: 499, failed: 1, busy: false, pending: 0 });
        expect(q.snapshot().items[7].error).toBe('invalid');
        await q.resume('failed');
        expect(q.snapshot().summary.ready).toBe(500);
        expect(peak).toBe(1);
        expect(count).toBe(501);
        expect(JSON.stringify(q.snapshot().summary)).not.toContain('private');
    });

    it('ignores a late result on cancellation and resumes unfinished work', async () => {
        const { promise, resolve } = pendingRead();
        const read = vi.fn().mockReturnValueOnce(promise).mockResolvedValue([sheet()]);
        const q = new FileQueue(read);
        q.add([file(1), file(2)], limits, plan);
        expect(q.snapshot().items[0].stage).toBe('processing');
        q.cancel();
        expect(read.mock.calls[0][2].aborted).toBe(true);
        resolve([sheet()]);
        await q.run();
        expect(q.snapshot().summary.cancelled).toBe(2);
        expect(q.snapshot().items[0].pages).toHaveLength(0);
        await q.resume('cancelled');
        expect(q.snapshot().summary.ready).toBe(2);
        expect(read).toHaveBeenCalledTimes(3);
    });

    it('does not reinsert a removed file, including during an appended batch', async () => {
        const { promise, resolve } = pendingRead();
        const q = new FileQueue(vi.fn().mockReturnValueOnce(promise).mockResolvedValue([sheet()]));
        q.add([file(1), file(2)], limits, plan);
        q.remove(q.snapshot().selected!.id);
        q.add([file(3)], limits, plan);
        resolve([sheet()]);
        await q.run();
        expect(q.snapshot().summary).toMatchObject({ count: 2, ready: 2, pending: 0 });
        expect(q.snapshot().selected?.file.name).toBe(file(2).name);
    });

    it('advances from the selected document and wraps around to skipped reviews', async () => {
        const q = new FileQueue(async () => [sheet()]);
        q.add([file(1), file(2), file(3)], limits, plan);
        await q.run();
        q.select(1);
        for (const index of [2, 0, -1]) {
            q.approvePage(q.snapshot().selected!, 0);
            expect(q.nextReady()).toBe(index);
            if (index >= 0) q.select(index);
        }
    });

    it('requires every page, preserves covers and invalidates prior approvals and exports', async () => {
        const q = new FileQueue(async () => [sheet(), { ...sheet(), regions: [{ ...box, kind: 'cover' }] }]);
        q.add([file(1)], limits, plan);
        await q.run();
        const current = () => q.snapshot().selected!;
        const old = current();
        expect(q.approvePage(old, 0)).toBe(1);
        expect(approved(current())).toBe(false);
        expect(() => q.approvePage(old, 1)).toThrow('expired');
        expect(q.approvePage(current(), 1)).toBe(-1);
        expect(approved(current())).toBe(true);
        const handle = await q.produce(async () => ({ name: 'document.pdf', blob: new Blob(['ok']) }));
        expect(q.take(handle.id).blob.size).toBe(2);
        q.edit(current(), 1, []);
        expect(current().pages[1].regions[0].kind).toBe('cover');
        expect(approved(current())).toBe(false);
        expect(() => q.take(handle.id)).toThrow('expired');
    });

    it('cannot approve an unchanged input or export a stale copy after clear', async () => {
        const q = new FileQueue(async () => [{ ...sheet(), regions: [] }]);
        q.add([file(1)], limits, plan);
        await q.run();
        expect(() => q.approvePage(q.snapshot().selected!, 0)).toThrow('invalid');
        const pending = q.produce(async () => ({ name: 'a', blob: new Blob() }));
        q.clear();
        await expect(pending).rejects.toThrow('expired');
        expect(q.snapshot().summary.count).toBe(0);
    });

    it('isolates app visits and named queues, even with matching ids', async () => {
        const a = new UiStore('same'), b = new UiStore('same');
        const main = workspace(a, 'docs');
        main.add([file(1)], limits, readPlan({}));
        expect(workspace(a, 'docs')).toBe(main);
        expect(workspace(a, 'images').snapshot().summary.count).toBe(0);
        expect(workspace(b, 'docs').snapshot().summary.count).toBe(0);
        expect(() => workspace(a, 'constructor')).toThrow();
        expect(() => workspace(a, '__proto__')).toThrow();
        expect(a.getUiSnapshot().files?.docs.count).toBe(1);
        expect(JSON.stringify(a.getUiSnapshot())).not.toContain('private');
        const handle = await main.produce(async () => ({ name: 'a', blob: new Blob() }));
        expect(() => workspace(b, 'docs').take(handle.id)).toThrow();
        clearWorkspaces(a);
        expect(main.snapshot().summary.count).toBe(0);
        expect(() => main.take(handle.id)).toThrow();
    });
});
