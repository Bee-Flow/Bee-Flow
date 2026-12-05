/**
 * An in-memory `expo-file-system` (the `Directory` / `File` / `Paths` API) for
 * tests that write downloads into the cache. Files live in the map the test
 * owns (passed as a getter: jest runs the factory before the test's own
 * `const` is set), keyed by uri, so a test can read what was written and see what was
 * left behind:
 *
 *   const mockFiles: FakeFiles = new Map();
 *   jest.mock('expo-file-system', () =>
 *       jest.requireActual<typeof import('@/shared/testing/fakeFileSystem')>('@/shared/testing/fakeFileSystem').fakeFileSystem(() => mockFiles),
 *   );
 */

export type FakeFiles = Map<string, { bytes: number[]; exists: boolean }>;

export function fakeFileSystem(filesOf: () => FakeFiles) {
    const uriOf = (dir: unknown) => (typeof dir === 'string' ? `file:///${dir}` : (dir as { uri: string }).uri);

    class Directory {
        uri: string;
        exists = true;
        constructor(parent: unknown, name?: string) {
            this.uri = name === undefined ? uriOf(parent) : `${uriOf(parent)}/${name}`;
        }
        create() {}
    }

    class File {
        uri: string;
        constructor(dir: unknown, name: string) {
            this.uri = `${uriOf(dir)}/${name}`;
        }
        private get entry() {
            const files = filesOf();
            if (!files.has(this.uri)) files.set(this.uri, { bytes: [], exists: false });
            return files.get(this.uri)!;
        }
        get exists() {
            return this.entry.exists;
        }
        get size() {
            return this.entry.bytes.length;
        }
        create() {
            this.entry.exists = true;
            this.entry.bytes = [];
        }
        delete() {
            this.entry.exists = false;
            this.entry.bytes = [];
        }
        write(bytes: Uint8Array) {
            this.entry.bytes.push(...bytes);
        }
        open() {
            return { writeBytes: (b: Uint8Array) => this.write(b), close: jest.fn() };
        }
        moveSync(to: File) {
            filesOf().set(to.uri, { ...this.entry });
            filesOf().delete(this.uri);
            this.uri = to.uri;
        }
    }

    return { Directory, File, Paths: { cache: 'cache' } };
}
