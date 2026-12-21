import { apiJson, apiRequest } from '@/api/typedRequest';

/**
 * App Studio: the code of an app (server routes/studioApps/code.mts).
 *
 *   fetchCodeOverview(appId, build?)  the files, the declared components and a build: `build` (the
 *                                     draft's pin) or the stored pin's; whether it is stale for the
 *                                     app's data model, and the current one when it is stored (owner)
 *   fetchCodeFile(appId, path)        one file's text and version (owner)
 *   fetchCodeArtifact(appId, sha)     a build's bundle as text (owner, or the published audience)
 *   checkCodeModel(appId, model)      before a data-model save: the type errors it would give the code
 *   writeCodeFile(appId, path, ...)   a hand edit of one file, compare-and-set on its version (manager);
 *                                     expectedVersion 0 creates a file that is not there yet
 *   deleteCodeFile(appId, path, v)    delete one file, the same compare-and-set (manager)
 *   buildCode(appId)                  build the working tree; the answer carries the pin for the draft (manager)
 *   reportCodeErrors(appId, errors)   failures of code components on the app page, as classes (viewer)
 */

export interface CodeFileSummary { path: string; size: number; version: number; origin: string; updatedAt: string | null }
export interface CodeDiagnostic { file: string; line: number; col: number; code: string; message: string }
interface CodeBuildSummary { buildId: string; status: 'ok' | 'failed'; diagnostics: CodeDiagnostic[]; createdAt: string | null; artifact: string | null }
/** The pin a draft takes for a build: what the build pins in `definition.code`. */
export interface CodePin { tree: string; build: string; schema: string; bundle?: string; libraries?: Record<string, string> }
export interface CodeOverview {
    off: string | null; files: CodeFileSummary[]; components: string[]; build: CodeBuildSummary | null;
    /** The build was made for another data model or other component schemas than the app has now. */
    stale?: boolean;
    /** The stored build that matches them (the product built it after a model save), with its pin. */
    current?: (CodeBuildSummary & { pin: CodePin }) | null;
}
export interface CodeModelCheck { changed: boolean; ok: boolean; diagnostics: CodeDiagnostic[] }
export interface CodeFile { path: string; version: number; text: string }

/** The 64 hex characters of a `sha256:<hex>` reference, or '' for anything else. */
function digestOf(ref: unknown): string {
    if (typeof ref !== 'string' || !ref.startsWith('sha256:')) return '';
    const hex = ref.slice('sha256:'.length);
    return hex.length === 64 && [...hex].every((ch) => (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')) ? hex : '';
}

export function fetchCodeOverview(appId: string, build?: string | null): Promise<CodeOverview> {
    return apiJson<'GET /api/studio-apps/{id}/code', CodeOverview>('GET /api/studio-apps/{id}/code', { params: { id: appId }, ...(build ? { query: { build } } : {}) });
}

export function fetchCodeFile(appId: string, path: string): Promise<CodeFile> {
    return apiJson<'GET /api/studio-apps/{id}/code/file', CodeFile>('GET /api/studio-apps/{id}/code/file', { params: { id: appId }, query: { path } });
}

export async function fetchCodeArtifact(appId: string, ref: string): Promise<string> {
    const res = await apiRequest('GET /api/studio-apps/{id}/code/artifacts/{digest}', { params: { id: appId, digest: digestOf(ref) } });
    return res.text();
}

/** What a hand edit answers: the file's new version (`changed` false when the text was the same). */
export interface CodeWrite { path: string; version: number; sha256: string; changed: boolean }
/** A build of the working tree against the draft: its report and the pin the editor puts in the draft. */
export interface CodeBuildOutcome { status: 'ok' | 'failed'; buildId: string; cached: boolean; diagnostics: CodeDiagnostic[]; pin: CodePin }

/**
 * Write one file by hand, compare-and-set on the version it was opened at. A file another hand
 * changed in between is refused with 409 `code_file_conflict` and the version it is at now.
 */
export function writeCodeFile(appId: string, path: string, text: string, expectedVersion: number): Promise<CodeWrite> {
    return apiJson<'PUT /api/studio-apps/{id}/code/file', CodeWrite>('PUT /api/studio-apps/{id}/code/file', { params: { id: appId }, query: { path }, body: { text, expectedVersion } });
}

/** Delete one file by hand, compare-and-set on the version it was opened at (409 `code_file_conflict` as for a write). */
export function deleteCodeFile(appId: string, path: string, expectedVersion: number): Promise<{ path: string; deleted: true }> {
    return apiJson<'DELETE /api/studio-apps/{id}/code/file', { path: string; deleted: true }>('DELETE /api/studio-apps/{id}/code/file', { params: { id: appId }, query: { path }, body: { expectedVersion } });
}

/** Build the working tree. `libraries` is the draft's pins on the organisation's libraries when it has not saved them yet. */
export function buildCode(appId: string, libraries?: Record<string, string>): Promise<CodeBuildOutcome> {
    return apiJson<'POST /api/studio-apps/{id}/code/build', CodeBuildOutcome>('POST /api/studio-apps/{id}/code/build', { params: { id: appId }, ...(libraries ? { body: { libraries } } : {}) });
}

export interface NewComponent { name: string; declaration: Record<string, unknown>; pin: CodePin }

/** Start a reusable component on the same project, without opening a source editor. */
export function createCustomComponent(appId: string, name: string, label: string) {
    return apiJson<'POST /api/studio-apps/{id}/code/build', NewComponent>('POST /api/studio-apps/{id}/code/build', {
        params: { id: appId }, body: { create: { name, label } },
    });
}

/** A failure of a code component on the app page, as a class (never a message or a value). */
export type CodeErrorKind = 'load' | 'render' | 'call' | 'too_large' | 'rate' | 'busy' | 'timeout';
export interface CodeErrorEntry { component: string; buildId: string | null; kind: CodeErrorKind }

/** Report failures of code components for the watch after going live; only a build the caller may load counts. */
export function reportCodeErrors(appId: string, errors: CodeErrorEntry[]): Promise<{ recorded: number }> {
    return apiJson<'POST /api/studio-apps/{id}/code/errors', { recorded: number }>('POST /api/studio-apps/{id}/code/errors', { params: { id: appId }, body: { errors } });
}

export function checkCodeModel(appId: string, model: object): Promise<CodeModelCheck> {
    return apiJson<'POST /api/studio-apps/{id}/code/check-model', CodeModelCheck>('POST /api/studio-apps/{id}/code/check-model', { params: { id: appId }, body: { model: model as Record<string, unknown> } });
}
