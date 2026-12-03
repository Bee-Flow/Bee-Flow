/**
 * A Word, PowerPoint or old Excel file of a connected folder as the document converter's PDF, and a workbook as a
 * window of its grid: what the file viewer needs to show an Office file read-only.
 *
 * The bytes are fetched exactly as for opening the file (driveOpen.mts: the viewer's own credential, inside the
 * connected folder, within DRIVE_OPEN_MAX_MB, the first bytes fitting the type). A PDF is asked of the converter as the
 * viewer (their own `users/<id>/` prefix, interactive priority, core/documents/preview/previewSource.mts); the converter
 * keeps it in its cache under that prefix, and the stored picture is noted (drivePreviewIndex.mts) so it goes when the
 * folder is disconnected, by the kill switch, or after DRIVE_PREVIEW_CACHE_HOURS. A grid is read from the bytes by the
 * workbook worker and stores nothing.
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { OfficeRenderer, RenderResult } from '../preview/previewSource.mts';
import type { Viewer } from './driveAccess.mts';
import type { DriveDeps } from './driveDeps.mts';
import { ownConnection } from './driveListing.mts';
import { openFile } from './driveOpen.mts';
import { extensionOf } from './driveViewer.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

/** Formats the converter makes a PDF of (a PDF opens as itself, a workbook as its grid). */
export const PDF_PREVIEW_FORMATS: ReadonlySet<string> = new Set(['docx', 'pptx', 'xls']);
/** Formats shown as a grid. */
export const GRID_PREVIEW_FORMATS: ReadonlySet<string> = new Set(['xlsx']);

export interface GridInput { bytes: Buffer; format: string; sheet: string | null; rowsFrom: number; rowsTo: number; locale: string }
export type GridResult = { status: 'ready'; grid: unknown } | { status: 'failed'; message: string };

export interface DrivePreviewDeps {
    renderer: OfficeRenderer;
    grid: (input: GridInput) => Promise<GridResult>;
    /** How long a PDF ask waits on a conversion on its way before it answers "ask again". */
    waitMs: number;
}

const unsupported = (): Error => new HttpError(415, 'preview_unsupported', 'There is no preview for this kind of file.');

/** The checked bytes of one file, with its format, when the format is one of `formats`. */
async function bytesOf(deps: DriveDeps, viewer: Viewer, id: string, item: string, formats: ReadonlySet<string>): Promise<{ bytes: Buffer; format: string }> {
    const opened = await openFile(deps, viewer, id, { item });
    const format = extensionOf(opened.name);
    if (!formats.has(format)) {
        opened.abort();
        throw unsupported();
    }
    const parts: Buffer[] = [];
    for await (const chunk of opened.chunks) parts.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    return { bytes: Buffer.concat(parts), format };
}

/** The converter's PDF of a Word, PowerPoint or old Excel file, or where it is; a stored picture is noted. */
export async function drivePdfPreview(deps: DriveDeps, preview: DrivePreviewDeps, viewer: Viewer, id: string, item: string): Promise<RenderResult> {
    const conn = await ownConnection(deps, viewer, id);
    const { bytes, format } = await bytesOf(deps, viewer, id, item, PDF_PREVIEW_FORMATS);
    const input = { bytes, format, ownerPrefix: `users/${viewer.userId}/`, priority: 'interactive' as const };
    const { pdfPreviewWithin } = nodeRequire('../preview/previewSource.mts') as typeof import('../preview/previewSource.mts');
    const made = await pdfPreviewWithin(input, preview.renderer, { waitMs: preview.waitMs });
    if (made.status === 'ready') {
        const sha = createHash('sha256').update(bytes).digest('hex');
        await deps.previews.note(viewer.orgId, { userId: viewer.userId, connectionId: conn.id, provider: conn.provider, locationId: conn.locationId, sha });
    }
    return made;
}

/** A window of rows of a workbook's sheet. */
export async function driveGridPreview(
    deps: DriveDeps, preview: DrivePreviewDeps, viewer: Viewer, id: string,
    query: { item: string; sheet: string | null; rowsFrom: number; rowsTo: number; locale: string },
): Promise<GridResult> {
    const { bytes, format } = await bytesOf(deps, viewer, id, query.item, GRID_PREVIEW_FORMATS);
    return preview.grid({ bytes, format, sheet: query.sheet, rowsFrom: query.rowsFrom, rowsTo: query.rowsTo, locale: query.locale });
}

/** The real collaborators: the document converter and the workbook worker. */
export function realDrivePreviewDeps(): DrivePreviewDeps {
    const { defaultOfficeRenderer } = nodeRequire('../preview/previewSource.mts') as typeof import('../preview/previewSource.mts');
    const { gridWindowOf } = nodeRequire('../preview/gridSource.mts') as typeof import('../preview/gridSource.mts');
    const worker = nodeRequire('../ooxml/worker.mts') as typeof import('../ooxml/worker.mts');
    return {
        renderer: defaultOfficeRenderer(),
        grid: (input) => gridWindowOf(input, { runJob: (request) => worker.runOoxmlJob(request) }) as Promise<GridResult>,
        waitMs: 1500,
    };
}
