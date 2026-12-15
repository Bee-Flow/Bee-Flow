import type { Limits } from './types';

const bounded = (input: unknown, fallback: number, max: number) =>
    typeof input === 'number' && Number.isInteger(input) && input > 0 ? Math.min(input, max) : fallback;

export function readLimits(input: Record<string, unknown>): Limits {
    return {
        maxFiles: bounded(input.maxFiles, 100, 500),
        maxBytes: bounded(input.maxFileMB, 32, 64) * 1024 * 1024,
        accept: typeof input.accept === 'string' && input.accept.trim() ? input.accept.trim().toLowerCase() : '.pdf',
    };
}

function allowed(file: File, rule: string): boolean {
    const mime = file.type.toLowerCase();
    if (rule === '*' || rule === '*/*') return true;
    if (rule.startsWith('.')) return file.name.toLowerCase().endsWith(rule);
    if (rule.endsWith('/*')) return mime.startsWith(rule.slice(0, -1));
    return !!mime && rule === mime;
}

const signature = (file: File) => JSON.stringify([file.webkitRelativePath || file.name, file.size, file.lastModified]);

export function selectFiles(current: readonly File[], input: readonly File[], limits: Limits) {
    const seen = new Set(current.map(signature));
    const accepted: File[] = [];
    const skipped = { type: 0, size: 0, duplicate: 0, excess: 0 };
    const types = limits.accept.split(',').map(s => s.trim()).filter(Boolean);
    for (const file of input) {
        const key = signature(file);
        if (!types.some(t => allowed(file, t))) skipped.type++;
        else if (file.size > limits.maxBytes) skipped.size++;
        else if (seen.has(key)) skipped.duplicate++;
        else if (current.length + accepted.length >= limits.maxFiles) skipped.excess++;
        else {
            accepted.push(file);
            seen.add(key);
        }
    }
    return { accepted, skipped };
}
