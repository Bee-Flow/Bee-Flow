/**
 * fetchPdfPreview: the rendition arrives, is on its way, or cannot be made
 * here; each is an answer, and anything else is the server's own error.
 */

import { fetch as expoFetch } from 'expo/fetch';

import { fetchPdfPreview, previewCacheName } from './previewFile';
import { setServerUrl } from './server';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const mockFiles = new Map<string, { bytes: number[]; exists: boolean }>();

jest.mock('expo-file-system', () => {
    class Directory {
        uri = 'file:///cache/session';
        exists = true;
        create() {}
    }
    class File {
        uri: string;
        constructor(dir: { uri: string }, name: string) {
            this.uri = `${dir.uri}/${name}`;
        }
        private get entry() {
            if (!mockFiles.has(this.uri)) mockFiles.set(this.uri, { bytes: [], exists: false });
            return mockFiles.get(this.uri)!;
        }
        get exists() { return this.entry.exists; }
        get size() { return this.entry.bytes.length; }
        create() { this.entry.exists = true; this.entry.bytes = []; }
        delete() { this.entry.exists = false; this.entry.bytes = []; }
        write(bytes: Uint8Array) { this.entry.bytes.push(...bytes); }
        open() { return { writeBytes: (b: Uint8Array) => this.write(b), close: jest.fn() }; }
        moveSync(to: File) { mockFiles.set(to.uri, { ...this.entry }); mockFiles.delete(this.uri); this.uri = to.uri; }
    }
    return { Directory, File, Paths: { cache: 'cache' } };
});

const fetchMock = expoFetch as unknown as jest.Mock;
const answer = (status: number, json: unknown = {}, bytes: number[] = []) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => json,
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
    body: null,
});

beforeAll(async () => { await setServerUrl('https://bee.example'); });
beforeEach(() => { mockFiles.clear(); fetchMock.mockReset(); });

it('writes the PDF into the session cache and asks for the stored file by its key', async () => {
    fetchMock.mockResolvedValue(answer(200, {}, [1, 2, 3]));
    const out = await fetchPdfPreview('users/u1/chat/a.docx', 'a.docx');
    expect(out).toEqual({ kind: 'ready', uri: `file:///cache/session/${previewCacheName('users/u1/chat/a.docx', 'a.docx')}` });
    expect(mockFiles.get((out as { uri: string }).uri)?.bytes).toEqual([1, 2, 3]);
    expect(fetchMock.mock.calls[0][0]).toBe('https://bee.example/api/file-previews?file=users%2Fu1%2Fchat%2Fa.docx&part=pdf');
});

it('keeps the versions of one file apart and reuses a rendition it has', async () => {
    expect(previewCacheName('users/u1/a-1', 'a.docx')).not.toBe(previewCacheName('users/u1/a-2', 'a.docx'));
    fetchMock.mockResolvedValue(answer(200, {}, [9]));
    await fetchPdfPreview('k1', 'a.docx');
    await fetchPdfPreview('k1', 'a.docx');
    expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('says how long to wait when the rendition is on its way', async () => {
    fetchMock.mockResolvedValueOnce(answer(202, { retryAfterMs: 800 })).mockResolvedValueOnce(answer(202, {}));
    expect(await fetchPdfPreview('k', 'a.docx')).toEqual({ kind: 'waiting', retryAfterMs: 800 });
    expect(await fetchPdfPreview('k', 'a.docx')).toEqual({ kind: 'waiting', retryAfterMs: 3000 });
});

it('says there is no preview when no converter is here or the kind is not previewed', async () => {
    fetchMock.mockResolvedValueOnce(answer(503, { code: 'renderer_unavailable' })).mockResolvedValueOnce(answer(415));
    expect(await fetchPdfPreview('k', 'a.docx')).toEqual({ kind: 'unavailable' });
    expect(await fetchPdfPreview('k', 'a.png')).toEqual({ kind: 'unavailable' });
});

it('throws the server reason for any other failure and leaves no file', async () => {
    fetchMock.mockResolvedValue(answer(422, { error: 'The preview could not be made.' }));
    await expect(fetchPdfPreview('k', 'a.docx')).rejects.toThrow('The preview could not be made.');
    expect([...mockFiles.values()].some((f) => f.exists)).toBe(false);
});
