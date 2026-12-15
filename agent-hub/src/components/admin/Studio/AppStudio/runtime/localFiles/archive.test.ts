// @vitest-environment node
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildDownload, localSources, safeName, type Source } from './archive';
import { FileQueue } from './queue';
import { readPlan } from './regions';
import { readLimits } from './intake';

function source(name: string, value: string): Source {
    return { load: async () => ({ name, blob: new Blob([value]) }) };
}

const signal = new AbortController().signal;

describe('local file exports', () => {
    it('preserves the contents of every entry and resolves collisions without accepting paths', async () => {
        const input = [source('../A.txt', 'first'), source('c:\\path\\a.TXT', 'second'), source('a.txt', 'third')];
        const archive = await buildDownload(input, signal, '../batch.ZIP');
        const zip = await JSZip.loadAsync(await archive.blob.arrayBuffer(), { checkCRC32: true });
        expect(archive.name).toBe('batch.zip');
        expect(archive.blob.type).toBe('application/zip');
        expect(Object.keys(zip.files)).toEqual(['A.txt', 'a-2.TXT', 'a-3.txt']);
        const text = await Promise.all(Object.values(zip.files).map(entry => entry.async('string')));
        expect(text).toEqual(['first', 'second', 'third']);
    });

    it('also sanitizes long, reserved, control and direction-changing single download names', async () => {
        const direct = await buildDownload([source('folder/name\u202e\u0000.txt', 'ok')], signal);
        expect(direct.name).toBe('name_.txt');
        expect(await direct.blob.text()).toBe('ok');
        for (const name of ['', '.', '..', 'foo/..', 'NUL', 'con.txt', 'constructor', 'abc' + ' '.repeat(143) + 'LPT1.md']) {
            expect(safeName(name)).toBe('file');
        }
    });

    it('refuses oversized inputs before loading any file and discards failures and cancelled archives', async () => {
        const load = vi.fn();
        await expect(buildDownload([{ size: 300 * 1024 * 1024, load }], signal)).rejects.toThrow('large');
        await expect(buildDownload(Array.from({ length: 501 }, () => ({ load })), signal)).rejects.toThrow('large');
        expect(load).not.toHaveBeenCalled();
        const broken = { load: async () => { throw new Error('inaccessible'); } };
        await expect(buildDownload([source('a', 'OK'), broken, { load }], signal)).rejects.toThrow('inaccessible');
        expect(load).not.toHaveBeenCalled();
        await expect(buildDownload([source('a', 'OK')], AbortSignal.abort(), 'docs')).rejects.toThrow();
        await expect(buildDownload([], signal)).rejects.toThrow('expired');
    });

    it('never substitutes an original file for a failed or unreviewed output', async () => {
        const queue = new FileQueue(async () => { throw new Error('read'); });
        const file = new File(['secret'], 'private.pdf');
        queue.add([file], readLimits({}), readPlan({}));
        expect(localSources(queue.snapshot().items)).toHaveLength(0);
        const originals = localSources(queue.snapshot().items, true);
        expect((await originals[0].load(signal)).blob).toBe(file);
        await queue.process(readPlan({ process: 'review' }));
        expect(queue.snapshot().summary.failed).toBe(1);
        expect(localSources(queue.snapshot().items)).toHaveLength(0);
    });
});
