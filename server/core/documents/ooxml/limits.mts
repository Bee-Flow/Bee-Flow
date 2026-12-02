/**
 * The size caps of the Office package engine, read from the environment on every call
 * (a test sets process.env and calls again). 0 means unlimited (or no deadline) for each.
 *
 *   OFFICE_EDIT_MAX_FILE_BYTES   52428800 (50 MB)  largest file opened for inspect or edit
 *   OFFICE_EDIT_MAX_OPS          200               operations in one edit
 *   OFFICE_EDIT_TIMEOUT_MS       30000             deadline of one inspect or edit job in the parse worker
 *   OFFICE_INSPECT_MAX_CHARS     40000             characters of one inspect result page
 *   OFFICE_INSPECT_MAX_ROWS      200               rows (cells view) or items of one inspect result page
 *   OFFICE_EDIT_MAX_VERSIONS     20                stored versions per file per conversation
 *
 * Formatting and pictures (officeFormatLimits):
 *   OFFICE_EDIT_MAX_TARGETS      2000              objects one operation changes after its target is expanded:
 *                                                  shapes (PowerPoint slides + match), paragraphs (Word match);
 *                                                  Excel ranges are not counted
 *   OFFICE_EDIT_MAX_IMAGES       10                pictures one edit puts into a file
 *   OFFICE_IMAGE_MAX_LONG_EDGE   2560              pixels on the long edge of a picture put into a file
 *   OFFICE_IMAGE_MAX_BYTES       2097152 (2 MB)    bytes of one such picture after re-encoding
 *
 * The file panel (officeGridMaxRows):
 *   OFFICE_GRID_MAX_ROWS         200               rows of one page of an Excel sheet's grid
 *
 * Formula results (officeFormulaEvalMaxCells):
 *   OFFICE_FORMULA_EVAL_MAX_CELLS 200000          cells of one sheet up to which the product computes
 *                                                  formula results (grid display, results stored by an edit)
 *
 * The package guards (entries, unpacked bytes, bytes per part) are the shared
 * OFFICE_PACKAGE_* caps of core/documents/zipGuard.js.
 */
import { createRequire } from 'node:module';
import { envInt } from '../../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const { officePackageLimits } = nodeRequire('../zipGuard.js') as typeof import('../zipGuard.js');

const MIB = 1024 * 1024;

export const OFFICE_EDIT_DEFAULTS = Object.freeze({
    maxFileBytes: 50 * MIB,
    maxOps: 200,
    timeoutMs: 30_000,
    inspectMaxChars: 40_000,
    inspectMaxRows: 200,
    maxVersions: 20,
});

export interface OfficePackageCaps {
    /** Entries in one package (0 = unlimited). */
    maxEntries: number;
    /** All parts together, unpacked (0 = unlimited). */
    maxTotalBytes: number;
    /** One part, unpacked (0 = unlimited). */
    maxPartBytes: number;
}

export interface OfficeEditLimits {
    maxFileBytes: number;
    maxOps: number;
    timeoutMs: number;
    inspectMaxChars: number;
    inspectMaxRows: number;
    maxVersions: number;
    package: OfficePackageCaps;
}

/** The current caps. */
export function officeEditLimits(): OfficeEditLimits {
    const d = OFFICE_EDIT_DEFAULTS;
    const atLeastZero = { min: 0 };
    return {
        maxFileBytes: envInt('OFFICE_EDIT_MAX_FILE_BYTES', d.maxFileBytes, atLeastZero),
        maxOps: envInt('OFFICE_EDIT_MAX_OPS', d.maxOps, atLeastZero),
        timeoutMs: envInt('OFFICE_EDIT_TIMEOUT_MS', d.timeoutMs, atLeastZero),
        inspectMaxChars: envInt('OFFICE_INSPECT_MAX_CHARS', d.inspectMaxChars, atLeastZero),
        inspectMaxRows: envInt('OFFICE_INSPECT_MAX_ROWS', d.inspectMaxRows, atLeastZero),
        maxVersions: envInt('OFFICE_EDIT_MAX_VERSIONS', d.maxVersions, atLeastZero),
        package: officePackageLimits(),
    };
}

/** True when `count` passes `cap` (a cap of 0 never is passed). */
export function exceeds(count: number, cap: number): boolean {
    return cap > 0 && count > cap;
}

export const OFFICE_FORMAT_DEFAULTS = Object.freeze({
    maxTargets: 2000,
    maxImages: 10,
    imageMaxLongEdge: 2560,
    imageMaxBytes: 2 * MIB,
});

export interface OfficeFormatLimits {
    maxTargets: number;
    maxImages: number;
    imageMaxLongEdge: number;
    imageMaxBytes: number;
}

/** The caps of formatting and picture operations. */
export function officeFormatLimits(): OfficeFormatLimits {
    const d = OFFICE_FORMAT_DEFAULTS;
    const atLeastZero = { min: 0 };
    return {
        maxTargets: envInt('OFFICE_EDIT_MAX_TARGETS', d.maxTargets, atLeastZero),
        maxImages: envInt('OFFICE_EDIT_MAX_IMAGES', d.maxImages, atLeastZero),
        imageMaxLongEdge: envInt('OFFICE_IMAGE_MAX_LONG_EDGE', d.imageMaxLongEdge, atLeastZero),
        imageMaxBytes: envInt('OFFICE_IMAGE_MAX_BYTES', d.imageMaxBytes, atLeastZero),
    };
}

/** Rows of one page of the file panel's Excel grid (xlsx.grid); 0 = the whole sheet at once. */
export function officeGridMaxRows(): number {
    return envInt('OFFICE_GRID_MAX_ROWS', 200, { min: 0 });
}

/** Cells of one sheet up to which formula results are computed (0 = unlimited). */
export function officeFormulaEvalMaxCells(): number {
    return envInt('OFFICE_FORMULA_EVAL_MAX_CELLS', 200_000, { min: 0 });
}
