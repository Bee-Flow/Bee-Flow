import type { FileItem } from './types';
import { LocalFileError } from './types';
import { approved } from './summary';

const MAX_BYTES = 256 * 1024 * 1024;

export interface Download {
    name: string;
    blob: Blob;
}
export interface Source {
    size?: number;
    load: (signal: AbortSignal) => Promise<Download>;
}

/** Flatten paths, reject dot entries, strip controls and misleading Unicode
 * direction overrides, keep the extension and resolve case-insensitive clashes. */
export function safeName(input: string): string {
    const base = input.split(/[/\\]/).pop() || '';
    const cleaned = Array.from(base.normalize('NFC')).filter(c => c >= ' ' && c !== '\x7f').join('')
        .replace(/[<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '_').slice(-150).replace(/^[. ]+|[. ]+$/g, '');
    if (!cleaned || /^(con|prn|aux|nul|com\d|lpt\d|__proto__|constructor)(\.|$)/i.test(cleaned)) return 'file';
    return cleaned;
}

function uniqueName(input: string, used: Set<string>) {
    const name = safeName(input);
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = name.slice(stem.length);
    let next = name;
    for (let i = 2; used.has(next.toLowerCase()); i++) next = stem + '-' + i + ext;
    used.add(next.toLowerCase());
    return next;
}

export function localSources(items: readonly FileItem[], originals = false): Source[] {
    if (originals) return items.map(({ file }) => ({ size: file.size, load: async () => ({ blob: file, name: file.name }) }));
    return items.filter(approved).map(item => ({
        load: async signal => {
            const { redact } = await import('./flatten');
            // No original filename or folder name in an approved download.
            const number = item.id.slice('item-'.length).padStart(3, '0');
            return { name: 'document-' + number + '.pdf', blob: await redact(item, signal) };
        },
    }));
}

/** Refuse the whole operation on any failure. A partial archive looks
 * successful and cannot safely stand in for a reviewed batch. */
export async function buildDownload(sources: Source[], signal: AbortSignal, zipName?: string): Promise<Download> {
    signal.throwIfAborted();
    if (!sources.length) throw new LocalFileError('expired');
    if (sources.length > 500 || sources.reduce((n, s) => n + (s.size || 0), 0) > MAX_BYTES) throw new LocalFileError('large');
    if (zipName === undefined && sources.length === 1) {
        const { name, blob } = await sources[0].load(signal);
        signal.throwIfAborted();
        if (blob.size > MAX_BYTES) throw new LocalFileError('large');
        return { name: safeName(name), blob };
    }
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const used = new Set<string>();
    let total = 0;
    for (const source of sources) {
        signal.throwIfAborted();
        const item = await source.load(signal);
        total += item.blob.size;
        if (total > MAX_BYTES) throw new LocalFileError('large');
        zip.file(uniqueName(item.name, used), await item.blob.arrayBuffer(), { createFolders: false });
    }
    signal.throwIfAborted();
    const bytes = await zip.generateAsync({ type: 'uint8array', streamFiles: true, compression: 'STORE' });
    signal.throwIfAborted();
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
    return { name: safeName(zipName || 'documents').replace(/\.zip$/i, '') + '.zip', blob };
}

export function saveDownload({ name, blob }: Download) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    try {
        document.body.append(link);
        link.click();
    } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
}
