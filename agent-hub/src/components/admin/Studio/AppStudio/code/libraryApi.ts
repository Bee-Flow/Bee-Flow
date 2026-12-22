import { apiJson } from '@/api/typedRequest';

/**
 * App Studio: the code libraries of the organisation (server routes/studioApps/orgLibraries.mts) and
 * the administrator's switches of the fixed package (routes/studioCodeAdmin.mts).
 *
 *   fetchLibraries()                      the organisation's libraries with their latest release
 *   fetchLibrary(id)                      one library with its working files
 *   createLibrary(name, title)            a new, empty library (manager)
 *   saveLibrary(id, files, title?)        replace the working files (manager)
 *   releaseLibrary(id, note?)             the working files as a release (manager)
 *   removeLibrary(id)                     remove a library no app pins (manager)
 *   fetchReleases(id)                     the releases, newest first
 *   fetchVendors() / setVendorOff(...)    the fixed package and its switches (administrator of the installation)
 */

export interface LibrarySummary { id: string; name: string; title: string; fileCount: number; latest: { version: number; releaseHash: string } | null; updatedAt: string | null }
export interface LibraryFile { path: string; text: string }
export interface LibraryDetail { id: string; name: string; title: string; files: LibraryFile[] }
export interface LibraryRelease { releaseHash: string; version: number; note: string; fileCount: number; createdAt: string | null }
interface PackagePin { name: string; version: string; integrity: string }
export interface VendorRelease extends PackagePin {
    mode: 'bundle' | 'frame';
    license: string | null;
    revision: string;
    dependencies: PackagePin[];
}
export interface VendorStatus {
    name: string; major: number; offered: boolean; off: 'instance' | 'env' | null; problem: string | null;
    previous?: { version: string; revision: string } | null;
    release?: VendorRelease | null;
    check?: {
        id: string; revision: string; toolchain: string; stage: 'isolation' | 'compiler' | 'runtime' | 'passed';
        at: string; ok: boolean; bundle?: string;
    } | null;
}

export const LIBRARIES_KEY = ['studio-libraries'] as const;

export async function fetchLibraries(): Promise<LibrarySummary[]> {
    return (await apiJson<'GET /api/studio-apps/libraries', { libraries: LibrarySummary[] }>('GET /api/studio-apps/libraries')).libraries;
}

export async function fetchLibrary(id: string): Promise<LibraryDetail> {
    return (await apiJson<'GET /api/studio-apps/libraries/{libraryId}', { library: LibraryDetail }>('GET /api/studio-apps/libraries/{libraryId}', { params: { libraryId: id } })).library;
}

export async function createLibrary(name: string, title: string): Promise<LibraryDetail> {
    return (await apiJson<'POST /api/studio-apps/libraries', { library: LibraryDetail }>('POST /api/studio-apps/libraries', { body: { name, title } })).library;
}

export async function saveLibrary(id: string, files: LibraryFile[], title?: string): Promise<LibraryDetail> {
    return (await apiJson<'PUT /api/studio-apps/libraries/{libraryId}', { library: LibraryDetail }>('PUT /api/studio-apps/libraries/{libraryId}', { params: { libraryId: id }, body: { files, ...(title !== undefined ? { title } : {}) } })).library;
}

export async function releaseLibrary(id: string, note: string): Promise<{ release: LibraryRelease; created: boolean }> {
    return apiJson<'POST /api/studio-apps/libraries/{libraryId}/releases', { release: LibraryRelease; created: boolean }>('POST /api/studio-apps/libraries/{libraryId}/releases', { params: { libraryId: id }, body: { note } });
}

export async function removeLibrary(id: string): Promise<void> {
    await apiJson<'DELETE /api/studio-apps/libraries/{libraryId}', { removed: boolean }>('DELETE /api/studio-apps/libraries/{libraryId}', { params: { libraryId: id }, body: {} });
}

export async function fetchReleases(id: string): Promise<LibraryRelease[]> {
    return (await apiJson<'GET /api/studio-apps/libraries/{libraryId}/releases', { releases: LibraryRelease[] }>('GET /api/studio-apps/libraries/{libraryId}/releases', { params: { libraryId: id } })).releases;
}

export async function fetchVendors(): Promise<VendorStatus[]> {
    return (await apiJson<'GET /api/studio-code-admin/vendors', { vendors: VendorStatus[] }>('GET /api/studio-code-admin/vendors')).vendors;
}

export async function testVendorRelease(name: string, revision: string): Promise<VendorStatus[]> {
    return (await apiJson<'POST /api/studio-code-admin/vendors/test', { vendors: VendorStatus[] }>(
        'POST /api/studio-code-admin/vendors/test', { body: { name, revision } })).vendors;
}

export async function setVendorOff(name: string, off: boolean, approval?: { revision: string; checkId?: string }): Promise<VendorStatus[]> {
    return (await apiJson<'PUT /api/studio-code-admin/vendors', { vendors: VendorStatus[] }>(
        'PUT /api/studio-code-admin/vendors', { body: { name, off, ...approval } })).vendors;
}

/** The library pins a draft definition holds: name -> release hash. */
export function librariesOf(definition: unknown): Record<string, string> {
    const code = definition !== null && typeof definition === 'object' ? (definition as { code?: unknown }).code : null;
    const libs = code !== null && typeof code === 'object' ? (code as { libraries?: unknown }).libraries : null;
    const out: Record<string, string> = {};
    if (libs !== null && typeof libs === 'object') for (const [k, v] of Object.entries(libs)) if (typeof v === 'string') out[k] = v;
    return out;
}

/** The draft with `libraries` as the pins of its code (none left removes the key). */
export function withLibraries<T extends object>(definition: T, libraries: Record<string, string>): T {
    const code = (definition as { code?: unknown }).code !== null && typeof (definition as { code?: unknown }).code === 'object' ? { ...((definition as { code: Record<string, unknown> }).code) } : {};
    if (Object.keys(libraries).length) code.libraries = libraries; else delete code.libraries;
    return { ...definition, code };
}
