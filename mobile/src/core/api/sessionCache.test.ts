/**
 * The session cache folder: created on use, wiped whole, and a wipe never
 * throws (a sign-out must not fail on a cache). An export the person shares is
 * written there and deleted once the share sheet is done with it.
 */

import { clearSessionCache, sessionCacheDir, sessionExportFile, shareThenDelete } from './sessionCache';

const mockDirs = new Map<string, boolean>();
const mockFiles = new Map<string, string>();
let mockDeleteThrows = false;

jest.mock('expo-file-system', () => {
    const uriOf = (parent: unknown) => (typeof parent === 'string' ? `file:///${parent}` : (parent as { uri: string }).uri);
    class Directory {
        uri: string;
        constructor(parent: unknown, name: string) {
            this.uri = `${uriOf(parent)}/${name}`;
        }
        get exists() {
            return mockDirs.get(this.uri) ?? false;
        }
        create() {
            mockDirs.set(this.uri, true);
        }
        delete() {
            if (mockDeleteThrows) throw new Error('busy');
            mockDirs.set(this.uri, false);
        }
    }
    class File {
        uri: string;
        constructor(parent: unknown, name: string) {
            this.uri = `${uriOf(parent)}/${name}`;
        }
        get exists() {
            return mockFiles.has(this.uri);
        }
        create() {
            mockFiles.set(this.uri, '');
        }
        write(text: string) {
            mockFiles.set(this.uri, text);
        }
        delete() {
            mockFiles.delete(this.uri);
        }
    }
    return { Directory, File, Paths: { cache: 'cache' } };
});

beforeEach(() => {
    mockDirs.clear();
    mockFiles.clear();
    mockDeleteThrows = false;
});

describe('sessionCache', () => {
    it('creates the folder on use and deletes it on clear', () => {
        expect(sessionCacheDir().uri).toBe('file:///cache/session');
        expect(mockDirs.get('file:///cache/session')).toBe(true);
        clearSessionCache();
        expect(mockDirs.get('file:///cache/session')).toBe(false);
    });

    it('never throws on clear', () => {
        sessionCacheDir();
        mockDeleteThrows = true;
        expect(() => clearSessionCache()).not.toThrow();
    });
});

describe('exports', () => {
    it('are written in the session folder, so a sign-out takes them', () => {
        const file = sessionExportFile('Notes.md');
        expect(file.uri).toBe('file:///cache/session/exports/Notes.md');
        expect(mockFiles.get(file.uri)).toBe('');
    });

    it('start empty, also over an earlier export of the same name', () => {
        sessionExportFile('Notes.md').write('old');
        expect(mockFiles.get(sessionExportFile('Notes.md').uri)).toBe('');
    });

    it('are deleted once shared', async () => {
        const file = sessionExportFile('Notes.md');
        file.write('# Notes');
        const shared: string[] = [];
        await shareThenDelete(file, async (uri) => {
            shared.push(uri);
            expect(mockFiles.has(uri)).toBe(true);
        });
        expect(shared).toEqual([file.uri]);
        expect(mockFiles.has(file.uri)).toBe(false);
    });

    it('are deleted when the share fails too, and the failure still reaches the caller', async () => {
        const file = sessionExportFile('Notes.md');
        await expect(shareThenDelete(file, async () => { throw new Error('no share target'); })).rejects.toThrow('no share target');
        expect(mockFiles.has(file.uri)).toBe(false);
    });
});
