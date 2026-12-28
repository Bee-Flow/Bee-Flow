import { act, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stub } from '@/test/mocks';
import useActionRunner from '../useActionRunner';
import { UiStore, UiStoreContext } from '../uiState';
import * as inspect from './inspect';
import * as files from '../components/fileLoading';
import { readLimits } from './intake';
import { readPlan } from './regions';
import { workspace } from './workspace';
import type { Sheet } from './types';

const box = { x: .15, y: .2, width: .3, height: .05 };
const literal = (value: unknown) => ({ kind: 'static', value });
const area = { ...box, kind: 'term' } as const;

function setup(steps: Record<string, unknown>[], consent: boolean) {
    const ui = new UiStore();
    const queue = workspace(ui, 'files');
    const page: Sheet = {
        width: 420, height: 594, scan: true, ocr: 'read', approved: false,
        words: [{ ...box, text: 'private value' }], regions: [area],
    };
    const read = vi.fn().mockResolvedValue([page]);
    vi.spyOn(inspect, 'createReader').mockReturnValue({ read, dispose: vi.fn() });
    queue.add(['one.pdf', 'two.pdf'].map(name => new File(['private bytes'], name)), readLimits({}), readPlan({}));
    const confirm = vi.fn().mockResolvedValue(consent);
    const def = { schemaVersion: 7, actions: { run: { kind: 'sequence', steps } } };
    const result = renderHook(() => useActionRunner('app_files', stub<Parameters<typeof useActionRunner>[1]>(def), { confirm }), {
        wrapper: ({ children }: { children: ReactNode }) => <UiStoreContext.Provider value={ui}>{children}</UiStoreContext.Provider>,
    }).result;
    const run = async () => {
        let ok = false;
        await act(async () => { await result.current.runAction('run', { onSettled: success => { ok = success; } }); });
        return { ok, vars: result.current.vars };
    };
    return { ui, queue, read, confirm, run };
}

afterEach(() => vi.restoreAllMocks());

describe('browser-only actions through the Studio sequence runner', () => {
    it('can select and inspect one file, read the live UI scope, then add a template', async () => {
        const { run, read, ui } = setup([
            { kind: 'batch_process', operation: 'select', index: literal(1) },
            { kind: 'pdf_detect_regions', resultVar: 'found', terms: literal(['keyword']) },
            { kind: 'pdf_redact_regions', regions: literal([{ ...box, x: .5 }]), resultVar: 'change' },
            { kind: 'set_variable', name: 'review', value: { kind: 'formula', expr: 'ui.files.files.selected.regions' } },
        ], true);
        const { ok, vars } = await run();
        expect(ok).toBe(true);
        expect(read).toHaveBeenCalledTimes(1);
        expect(read.mock.calls[0][1].terms).toEqual(['keyword']);
        expect(vars.found).toMatchObject({ index: 1, regions: [{ ...area, page: 1 }] });
        expect(vars.change).toMatchObject({ added: 1, approved: false });
        expect(vars.review).toBe(2);
        expect(JSON.stringify({ vars, ui: ui.getUiSnapshot() })).not.toMatch(/private|one.pdf|two.pdf/);
    });

    it.each(['batch_process', 'pdf_detect_regions'])('keeps %s drawing detection local and summaries free of text', async kind => {
        const flags = { drawingDetection: true, hideDrawingNumbers: true };
        const { run, read, ui, confirm } = setup([{ kind, ...flags, resultVar: 'analysis' }], false);
        const { ok, vars } = await run();
        expect(ok).toBe(true);
        expect(read).toHaveBeenCalledTimes(kind === 'batch_process' ? 2 : 1);
        for (const [, plan] of read.mock.calls) expect(plan).toMatchObject({ process: 'review', ...flags });
        expect(vars.analysis).toBeDefined();
        expect(JSON.stringify({ vars, ui: ui.getUiSnapshot() })).not.toMatch(/private|one.pdf|two.pdf/);
        expect(confirm).not.toHaveBeenCalled();
    });

    it('never sends automatic OCR text through a result variable', async () => {
        const { run, confirm } = setup([{ kind: 'pdf_ocr', resultVar: 'reading' }], true);
        const { ok, vars } = await run();
        expect(ok).toBe(true);
        expect(vars.reading).toMatchObject({ pages: 1, scans: 1 });
        expect(JSON.stringify(vars)).not.toContain('private');
        expect(confirm).not.toHaveBeenCalled();
    });

    it('explicit text sharing needs consent and only the result variable receives text', async () => {
        const { run, confirm, ui } = setup([{ kind: 'pdf_ocr', resultVar: 'reading', shareText: true }], true);
        const { ok, vars } = await run();
        expect(ok).toBe(true);
        expect(confirm).toHaveBeenCalledOnce();
        expect(vars.reading).toMatchObject({ pages: [{ page: 1, words: [{ ...box, text: 'private value' }] }] });
        expect(JSON.stringify(ui.getUiSnapshot())).not.toContain('private');
    });

    it.each([
        { kind: 'pdf_ocr', shareText: true },
        { kind: 'zip_files', include: 'originals' },
    ])('discards $kind when the visit ends while asking for consent', async step => {
        const { run, queue, confirm } = setup([{ ...step, resultVar: 'data' }], true);
        confirm.mockImplementationOnce(async () => { queue.clear(); return true; });
        const { ok, vars } = await run();
        expect(ok).toBe(false);
        expect(confirm).toHaveBeenCalledOnce();
        expect(vars.data).toBeUndefined();
        expect(queue.snapshot().summary.count).toBe(0);
    });

    it('never fetches a URL or a path as a stored file descriptor', async () => {
        const load = vi.spyOn(files, 'fetchFileBlob').mockRejectedValue(new Error('Unexpected request'));
        const source = literal([{ fileId: 'item_a' }, { fileId: 'folder/item_b' }]);
        const { run } = setup([{ kind: 'zip_files', source, resultVar: 'archive' }], true);
        const { ok, vars } = await run();
        expect(ok).toBe(false);
        expect(load).not.toHaveBeenCalled();
        expect(vars.archive).toBeUndefined();
    });

    it.each([
        { kind: 'pdf_ocr', shareText: true },
        { kind: 'zip_files', include: 'originals' },
        { kind: 'download_files', include: 'originals' },
        { kind: 'batch_process', operation: 'clear' },
    ])('declining $kind stops the sequence without any result or data loss', async step => {
        const { queue, run, confirm } = setup([{ ...step, resultVar: 'data' }], false);
        const { ok, vars } = await run();
        expect(ok).toBe(false);
        expect(confirm).toHaveBeenCalledOnce();
        expect(vars.data).toBeUndefined();
        expect(queue.snapshot().summary.count).toBe(2);
    });
});
