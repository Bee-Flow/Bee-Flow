/**
 * The code tree of an app as one archive: a gzipped tar (ustar) of its files, for export and import
 * over the Studio MCP endpoint (app_code_export, app_code_import). Plain node: zlib and Buffer.
 *
 *   packTree([{ path, text }])  -> Buffer   (.tar.gz, files sorted, fixed times and modes)
 *   unpackTree(buffer)          -> { files } | { error }
 *
 * A path longer than the 100 bytes of a ustar name is written with a PAX extended header (`x`,
 * `path=`); the reader takes PAX `x` and GNU `L` long names, skips a PAX global header (`g`) and
 * directory entries, and checks every header's checksum.
 *
 * An archive is a claim from outside, taken whole or not at all:
 *   - only regular files are read; a link, a device or any other entry refuses the archive;
 *   - an AppleDouble file (`._name`, macOS metadata) is left out with a warning;
 *   - every other path and text goes through the same file rules as a write (codeTree.mts
 *     sanitizeCodePart: extensions, reserved names, the STUDIO_APP_CODE_BYTES budget): a file that
 *     fails them refuses the whole archive, naming it and why, so an import never drops part of a tree;
 *   - STUDIO_APP_CODE_ARCHIVE_BYTES (packed, default 5 MB) and STUDIO_APP_CODE_ARCHIVE_ENTRIES
 *     (entries, default 2000), each 0 = unlimited, and the unpacked size.
 * An import always builds again from the files (codeTools.mts importCode): nothing built elsewhere
 * is taken over.
 */

import { gunzipSync, gzipSync } from 'node:zlib';
import { codeBytesBudget, sanitizeCodePart, type CodePartFile } from './codeTree.mts';
import { envInt } from '../../utils/envNumber.mts';

const BLOCK = 512;
const UNPACKED_FALLBACK = 64 * 1024 * 1024;

/** STUDIO_APP_CODE_ARCHIVE_BYTES: the largest packed archive an import takes, in bytes; 0 = unlimited. */
export function archiveBytesMax(): number {
    return envInt('STUDIO_APP_CODE_ARCHIVE_BYTES', 5 * 1024 * 1024, { min: 0 });
}

/** STUDIO_APP_CODE_ARCHIVE_ENTRIES: the most entries an archive an import takes may hold; 0 = unlimited. */
export function archiveEntriesMax(): number {
    return envInt('STUDIO_APP_CODE_ARCHIVE_ENTRIES', 2000, { min: 0 });
}

function octal(value: number, width: number): string {
    return `${value.toString(8).padStart(width - 1, '0')}\0`;
}

function checksumOf(h: Buffer): number {
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
    return sum;
}

function header(name: string, size: number, type: string): Buffer {
    const h = Buffer.alloc(BLOCK, 0);
    Buffer.from(name, 'utf8').subarray(0, 100).copy(h, 0);
    h.write(octal(0o644, 8), 100, 'ascii');
    h.write(octal(0, 8), 108, 'ascii');
    h.write(octal(0, 8), 116, 'ascii');
    h.write(octal(size, 12), 124, 'ascii');
    h.write(octal(0, 12), 136, 'ascii');
    h.write(type, 156, 'ascii');
    h.write('ustar\0', 257, 'ascii');
    h.write('00', 263, 'ascii');
    h.write(`${checksumOf(h).toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    return h;
}

const pad = (n: number): Buffer => Buffer.alloc((BLOCK - (n % BLOCK)) % BLOCK, 0);

/** One PAX record, `<len> key=value\n`, its length counting itself. */
function paxRecord(key: string, value: string): string {
    const rest = ` ${key}=${value}\n`;
    let len = Buffer.byteLength(rest, 'utf8') + 1;
    while (String(len).length + Buffer.byteLength(rest, 'utf8') !== len) len += 1;
    return `${len}${rest}`;
}

/** The entry of one file: a PAX header with its path first when the path does not fit a ustar name. */
function entry(f: CodePartFile): Buffer[] {
    const body = Buffer.from(f.text, 'utf8');
    const out: Buffer[] = [];
    if (Buffer.byteLength(f.path, 'utf8') > 100) {
        const pax = Buffer.from(paxRecord('path', f.path), 'utf8');
        out.push(header('PaxHeader', pax.length, 'x'), pax, pad(pax.length));
    }
    out.push(header(f.path, body.length, '0'), body, pad(body.length));
    return out;
}

/** The files as a .tar.gz, sorted by path. */
export function packTree(files: CodePartFile[]): Buffer {
    const parts = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).flatMap(entry);
    parts.push(Buffer.alloc(BLOCK * 2, 0));
    return gzipSync(Buffer.concat(parts));
}

function text(buf: Buffer, start: number, length: number): string {
    const raw = buf.subarray(start, start + length);
    const end = raw.indexOf(0);
    return (end === -1 ? raw : raw.subarray(0, end)).toString('utf8');
}

/** The path of one entry: ustar's prefix and name. */
function entryPath(h: Buffer): string {
    const prefix = text(h, 345, 155);
    return prefix ? `${prefix}/${text(h, 0, 100)}` : text(h, 0, 100);
}

const clean = (path: string): string => (path.startsWith('./') ? path.slice(2) : path);

/** The `path` of a PAX extended header, or null. */
function paxPath(body: Buffer): string | null {
    let found: string | null = null;
    for (let at = 0; at < body.length;) {
        const space = body.indexOf(0x20, at);
        const len = space > at ? Number.parseInt(body.subarray(at, space).toString('ascii'), 10) : NaN;
        if (!Number.isFinite(len) || len <= 0) break;
        const record = body.subarray(space + 1, at + len - 1).toString('utf8');
        const eq = record.indexOf('=');
        if (eq > 0 && record.slice(0, eq) === 'path') found = record.slice(eq + 1);
        at += len;
    }
    return found;
}

type Raw = { path: string; text: string };
type Walk = { files: Raw[]; skipped: string[] };

/** What one header says, or why the archive is refused. */
function readHeader(tar: Buffer, at: number): { size: number; type: string; path: string; body: Buffer } | { error: string } {
    const h = tar.subarray(at, at + BLOCK);
    const stored = Number.parseInt(text(h, 148, 8).trim() || 'x', 8);
    if (stored !== checksumOf(h)) return { error: 'The archive is damaged: a header does not match its checksum.' };
    const size = Number.parseInt(text(h, 124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0 || at + BLOCK + size > tar.length) return { error: 'The archive is cut off or damaged.' };
    return { size, type: String.fromCharCode(h[156] || 0x30), path: entryPath(h), body: tar.subarray(at + BLOCK, at + BLOCK + size) };
}

/** The plain files of a tar, in order; PAX/GNU long names applied, metadata left out. */
function entriesOf(tar: Buffer): Walk | { error: string } {
    const out: Walk = { files: [], skipped: [] };
    const maxEntries = archiveEntriesMax();
    let longName: string | null = null;
    let count = 0;
    for (let at = 0; at + BLOCK <= tar.length;) {
        if (tar.subarray(at, at + BLOCK).every((b) => b === 0)) break;
        const h = readHeader(tar, at);
        if ('error' in h) return h;
        at += BLOCK + Math.ceil(h.size / BLOCK) * BLOCK;
        count += 1;
        if (maxEntries > 0 && count > maxEntries) return { error: `The archive holds more than ${maxEntries} entries (STUDIO_APP_CODE_ARCHIVE_ENTRIES).` };
        if (h.type === 'x') { longName = paxPath(h.body) ?? longName; continue; }
        if (h.type === 'L') { longName = text(h.body, 0, h.body.length); continue; }
        if (h.type === 'g' || h.type === '5') continue;
        const path = clean(longName ?? h.path);
        longName = null;
        if (h.type !== '0' && h.type !== '\0') return { error: `The archive holds "${path}", which is not a plain file (links and other entries are not taken).` };
        const base = path.slice(path.lastIndexOf('/') + 1);
        if (base.startsWith('._')) { out.skipped.push(path); continue; }
        out.files.push({ path, text: h.body.toString('utf8') });
    }
    return out;
}

type Unpacked = { files: CodePartFile[]; warnings: string[] } | { error: string };

/** The files of a .tar.gz, checked as code files; or why the whole archive is refused. */
export function unpackTree(packed: Buffer): Unpacked {
    const max = archiveBytesMax();
    if (max > 0 && packed.length > max) return { error: `The archive is ${packed.length} bytes; an import takes at most ${max} (STUDIO_APP_CODE_ARCHIVE_BYTES).` };
    const budget = codeBytesBudget();
    let tar: Buffer;
    try {
        tar = gunzipSync(packed, { maxOutputLength: budget > 0 ? budget * 2 + BLOCK * 4096 : UNPACKED_FALLBACK });
    } catch {
        return { error: 'The archive is not a gzipped tar file, or it unpacks to more than the code of one app may hold.' };
    }
    const walk = entriesOf(tar);
    if ('error' in walk) return walk;
    if (!walk.files.length) return { error: 'The archive holds no code files.' };
    const { items, warnings } = sanitizeCodePart(walk.files);
    // Part of a tree is never imported: a file the rules leave out refuses the whole archive.
    const PREFIX = 'A code file was left out: ';
    const why = warnings.map((w) => (w.startsWith(PREFIX) ? w.slice(PREFIX.length) : w));
    if (why.length) return { error: `The archive was refused, nothing was imported: ${why.slice(0, 5).join(' ')}` };
    return { files: items, warnings: walk.skipped.length ? [`Left out ${walk.skipped.length} macOS metadata file(s) (${walk.skipped.slice(0, 3).join(', ')}).`] : [] };
}
