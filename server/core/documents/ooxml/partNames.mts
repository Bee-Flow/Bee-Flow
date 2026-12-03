/**
 * Part names of an Office package (the zip entry names, without the leading "/"
 * that content types and absolute relationship targets write).
 *
 * A part name is never used as a file-system path, but a name an Office
 * application could not have written is refused all the same: empty, absolute,
 * with a backslash or a control character, with an empty, "." or ".." segment,
 * or a segment ending in ".". Part names compare without regard to case (the
 * package format says so), and percent-encoded and plain spellings of the same
 * name are the same part.
 */
import { officeError } from './errors.mts';

const CONTROL_LIMIT = 0x20;

function hasControlOrBackslash(name: string): boolean {
    for (let i = 0; i < name.length; i += 1) {
        const code = name.charCodeAt(i);
        if (code < CONTROL_LIMIT || code === 0x7f || name[i] === '\\') return true;
    }
    return false;
}

function badSegment(segment: string): boolean {
    return segment === '' || segment === '.' || segment === '..' || segment.endsWith('.');
}

/** Why `name` is not a usable part name, or null when it is. */
export function partNameProblem(name: string): string | null {
    if (typeof name !== 'string' || name === '') return 'empty name';
    if (name.startsWith('/')) return 'absolute name';
    if (hasControlOrBackslash(name)) return 'backslash or control character';
    if (name.split('/').some(badSegment)) return 'empty, "." or ".." segment';
    return null;
}

/** Throws unsafe_part_name for a name an Office package cannot hold. */
export function assertPartName(name: string): void {
    const problem = partNameProblem(name);
    if (problem) throw officeError('unsafe_part_name', problem);
}

/** A directory entry name ("xl/", "word/media/"): the same rules on what is before the final "/". */
export function directoryNameProblem(name: string): string | null {
    return name.endsWith('/') ? partNameProblem(name.slice(0, -1)) : 'not a directory name';
}

function percentDecoded(name: string): string {
    if (!name.includes('%')) return name;
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

/** The key two spellings of one part name share (case and percent-encoding ignored). */
export function partKey(name: string): string {
    return percentDecoded(name).toLowerCase();
}

export function samePartName(a: string, b: string): boolean {
    return partKey(a) === partKey(b);
}

/** "/xl/workbook.xml" (a content-type PartName) to "xl/workbook.xml". */
export function fromPartUri(uri: string): string {
    return uri.startsWith('/') ? uri.slice(1) : uri;
}

/** "xl/workbook.xml" to "/xl/workbook.xml". */
export function toPartUri(name: string): string {
    return name.startsWith('/') ? name : `/${name}`;
}

/** The extension without the dot, lower case ('' when none). */
export function extensionOf(name: string): string {
    const slash = name.lastIndexOf('/');
    const dot = name.lastIndexOf('.');
    return dot > slash ? name.slice(dot + 1).toLowerCase() : '';
}

/** The folder of a part ("xl/worksheets/sheet1.xml" -> "xl/worksheets"; '' at the root). */
export function folderOf(name: string): string {
    const slash = name.lastIndexOf('/');
    return slash < 0 ? '' : name.slice(0, slash);
}
