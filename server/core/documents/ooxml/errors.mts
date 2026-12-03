/**
 * The errors of the Office package engine (core/documents/ooxml/).
 *
 * Every refusal is an OfficeFileError with a stable `code` and a plain English
 * sentence a person can read (`message`). Callers branch on `code`; the chat
 * tool forwards or translates the sentence. `detail` names the part or the
 * limit for logs and tests; it never holds a byte of file content.
 *
 *   code                 when
 *   encrypted            a password-protected Office file (a CFB container holding an EncryptedPackage)
 *   legacy_format        another CFB container: an old binary .doc, .xls or .ppt
 *   not_office           not a zip package, or a zip package without an Office main part
 *   unsupported_format   an Office package of a kind the engine does not edit (.xlsb, Visio, ...)
 *   too_large            the file is larger than OFFICE_EDIT_MAX_FILE_BYTES
 *   package_limits       the zip guards refused it (entries, unpacked size, ratio, a lying part)
 *   malformed_xml        an XML part is not well-formed
 *   xml_doctype          an XML part declares a DOCTYPE or an ENTITY
 *   unsafe_part_name     a part name that is absolute, climbs out (..), holds a backslash, or repeats
 *   unsafe_relationship  a relationship target that leaves the package or is not a plain part name
 *   part_missing         a part the operation reads or changes is not in the package
 *   part_exists          a part to add is already in the package
 *   not_xml              text was asked of a part that is not XML
 *   unsupported_encoding an XML part in an encoding other than UTF-8 or UTF-16
 *   invalid_splice       splices overlap or fall outside the text they change
 *   timeout              the job ran past its deadline in the parse worker
 *   worker_failed        the worker stopped or failed in a way none of the above names
 *   invalid_job          a worker job names no known handler
 */

export type OfficeErrorCode =
    | 'encrypted'
    | 'legacy_format'
    | 'not_office'
    | 'unsupported_format'
    | 'too_large'
    | 'package_limits'
    | 'malformed_xml'
    | 'xml_doctype'
    | 'unsafe_part_name'
    | 'unsafe_relationship'
    | 'part_missing'
    | 'part_exists'
    | 'not_xml'
    | 'unsupported_encoding'
    | 'invalid_splice'
    | 'timeout'
    | 'worker_failed'
    | 'invalid_job';

export const OFFICE_ERROR_MESSAGES: Readonly<Record<OfficeErrorCode, string>> = Object.freeze({
    encrypted: 'This file is protected with a password. It cannot be opened without the password, so it cannot be read or changed.',
    legacy_format: 'This is an older Office file (.doc, .xls or .ppt). Only .docx, .xlsx and .pptx files, and their macro-enabled versions, can be changed in place.',
    not_office: 'This file is not a Word, Excel or PowerPoint file.',
    unsupported_format: 'This kind of Office file cannot be changed in place. Word (.docx, .docm), Excel (.xlsx, .xlsm) and PowerPoint (.pptx, .pptm) files can.',
    too_large: 'This file is too large to be changed here.',
    package_limits: 'This file unpacks to far more data than a normal Office file, so it was not opened.',
    malformed_xml: 'This file is damaged: part of it is not valid XML, so it was not changed.',
    xml_doctype: 'This file contains an XML declaration that normal Office files never have, so it was not opened.',
    unsafe_part_name: 'This file contains a part with a name Office files never use, so it was not opened.',
    unsafe_relationship: 'This file points to a location outside itself in a way Office files do not, so it was not opened.',
    part_missing: 'A part of the file that this change needs is missing.',
    part_exists: 'The file already has a part with that name.',
    not_xml: 'That part of the file is not text that can be read or changed.',
    unsupported_encoding: 'Part of this file uses a text encoding that cannot be changed here.',
    invalid_splice: 'The change does not fit the text it changes, so nothing was changed.',
    timeout: 'Working on this file took too long, so it was stopped.',
    worker_failed: 'Working on this file failed.',
    invalid_job: 'This file operation is not known.',
});

const CODES = new Set<string>(Object.keys(OFFICE_ERROR_MESSAGES));

export class OfficeFileError extends Error {
    readonly code: OfficeErrorCode;
    /** The part or limit involved, for logs and tests; never file content. */
    readonly detail: string | undefined;

    constructor(code: OfficeErrorCode, message?: string, detail?: string) {
        super(message || OFFICE_ERROR_MESSAGES[code]);
        this.name = 'OfficeFileError';
        this.code = code;
        this.detail = detail;
    }
}

/** An OfficeFileError with the standard sentence for `code`. */
export function officeError(code: OfficeErrorCode, detail?: string): OfficeFileError {
    return new OfficeFileError(code, undefined, detail);
}

export function isOfficeFileError(err: unknown): err is OfficeFileError {
    return err instanceof OfficeFileError;
}

export function isOfficeErrorCode(value: unknown): value is OfficeErrorCode {
    return typeof value === 'string' && CODES.has(value);
}

/** The plain shape that crosses a worker boundary. */
export interface OfficeErrorShape {
    code: OfficeErrorCode;
    message: string;
    detail?: string;
}

export function officeErrorShape(err: OfficeFileError): OfficeErrorShape {
    return err.detail === undefined ? { code: err.code, message: err.message } : { code: err.code, message: err.message, detail: err.detail };
}

/** Rebuild an OfficeFileError from its shape; anything unknown becomes worker_failed. */
export function officeErrorFromShape(shape: unknown): OfficeFileError {
    const s = (shape && typeof shape === 'object' ? shape : {}) as Partial<OfficeErrorShape>;
    if (!isOfficeErrorCode(s.code)) return officeError('worker_failed');
    return new OfficeFileError(s.code, typeof s.message === 'string' ? s.message : undefined, typeof s.detail === 'string' ? s.detail : undefined);
}

/**
 * Any failure as an OfficeFileError: an OfficeFileError stays itself, a refusal of the zip
 * guards (core/documents/zipGuard.js, code 'zip_rejected') becomes package_limits (or
 * not_office when the bytes are no zip), anything else worker_failed. The original
 * message of a foreign error is kept in `detail` only.
 */
export function toOfficeFileError(err: unknown): OfficeFileError {
    if (err instanceof OfficeFileError) return err;
    const e = (err && typeof err === 'object' ? err : {}) as { code?: unknown; reason?: unknown; message?: unknown };
    const message = typeof e.message === 'string' ? e.message : String(err);
    if (e.code === 'zip_rejected') {
        return officeError(e.reason === 'not_a_zip' ? 'not_office' : 'package_limits', typeof e.reason === 'string' ? e.reason : message);
    }
    return officeError('worker_failed', message);
}
