// @typecheck strict
/**
 * OneDrive / Graph vocabulary for ./oneDrive.js and ./oneDriveWorkbook.js:
 * the select lists and limits, A1 addresses, the driveItem -> FileRef
 * mapping, the cTag marker, the refusal ref, the Graph error body, and the
 * workbook value and number-format codecs. Pure apart from reading an error
 * Response's body.
 */

'use strict';

const { formulaShaped } = require('../cells');
const { formatOf } = require('./index');
const { documentFormatOf, isDocumentsMode, isAllMode, DOCUMENTS_PAGE_SIZE } = require('./documents');
const { fallback } = require('../../../../../utils/bestEffort');

/** @typedef {import('./index').FileRef} FileRef */
/**
 * A Graph driveItem, the ITEM_SELECT / PROBE_SELECT fields of it.
 * @typedef {{ id?: string, name?: string, size?: number, eTag?: string, cTag?: string, lastModifiedDateTime?: string,
 *             file?: { mimeType?: string }, folder?: object, webUrl?: string, deleted?: object,
 *             parentReference?: { driveId?: string, id?: string, path?: string },
 *             remoteItem?: DriveItem, '@microsoft.graph.downloadUrl'?: string }} DriveItem
 */
/** @typedef {{ eTag: string|null, cTag: string|null, lastModifiedDateTime: string|null, size: number|null }} GraphMarker */

const provider = 'onedrive';
const oauthProvider = 'microsoft';
const integrationAppIds = ['onedrive'];

const PAGE_SIZE = 50;
/** The largest page a caller may ask Graph for (its own ceiling on a children listing). */
const MAX_PAGE_SIZE = 999;
const ITEM_SELECT = 'id,name,size,eTag,cTag,lastModifiedDateTime,file,folder,webUrl,parentReference,remoteItem';
const PROBE_SELECT = 'id,name,size,eTag,cTag,lastModifiedDateTime,file,folder,webUrl,parentReference,deleted,@microsoft.graph.downloadUrl';
/** Graph refuses a simple PUT …/content above this; larger bodies go through an upload session. */
const SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024;
/** Upload-session ranges must be multiples of 320 KiB; 10 of them per PUT. */
const UPLOAD_CHUNK = 10 * 320 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;
/** Redirects a content download may follow, each to a host of DRIVE_CONTENT_HOSTS again. */
const DOWNLOAD_MAX_REDIRECTS = 3;
/**
 * The hosts a pre-authenticated `@microsoft.graph.downloadUrl` or upload
 * session `uploadUrl` may point at: the domains Microsoft documents as the
 * file-content endpoints of OneDrive and SharePoint in the worldwide cloud.
 *   - sharepoint.com: OneDrive for Business and SharePoint Online
 *     ("Microsoft 365 URLs and IP address ranges", endpoint set 31);
 *   - files.1drv.com, storage.live.com, livefilestore.com, onedrive.live.com:
 *     consumer OneDrive file storage ("Required URLs and ports for OneDrive
 *     consumer", row 2);
 *   - up.1drv.com: the consumer upload-session host of Graph's own examples
 *     ("driveItem: createUploadSession", Graph v1.0).
 *   - microsoftpersonalcontent.com: where personal accounts' download links
 *     point now (my.microsoftpersonalcontent.com/personal/…/download.aspx),
 *     in place of files.1drv.com; not in Graph's documentation.
 * A host matches a domain when it is that domain or a subdomain of it. Graph is
 * reached at the worldwide endpoint only (integrations/msGraphClient.js
 * GRAPH_BASE), so the national-cloud domains are not on the list.
 */
const DRIVE_CONTENT_HOSTS = Object.freeze(['sharepoint.com', 'files.1drv.com', 'storage.live.com', 'livefilestore.com', 'onedrive.live.com', 'up.1drv.com', 'microsoftpersonalcontent.com']);

/**
 * Is this a link a drive download or upload may use: https, on a documented
 * content host, no credentials in the URL, the default port?
 * @param {unknown} link
 * @returns {boolean}
 */
function isDriveContentUrl(link) {
    if (typeof link !== 'string' || !link) return false;
    /** @type {URL} */
    let url;
    try { url = new URL(link); } catch { return false; }
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
    const host = url.hostname.toLowerCase();
    return DRIVE_CONTENT_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
/** Excel serial number formats: a d/m/y token outside a [colour] or literal. */
const DATE_FORMAT_RE = /[dmy]/i;
const TIME_FORMAT_RE = /[hs]|AM\/PM/i;

/**
 * 0-based column → letter(s).
 * @param {number|string} col
 */
function colLetter(col) {
    let n = Number(col) + 1;
    let s = '';
    while (n > 0) {
        const r = (n - 1) % 26;
        s = String.fromCharCode(65 + r) + s;
        n = Math.floor((n - 1) / 26);
    }
    return s;
}

/**
 * `Sheet1!C3:F20` → { sheet, first:{col,row}, last:{col,row} } (1-based rows, 0-based cols).
 * @param {string|null|undefined} address
 */
function parseAddress(address) {
    const s = String(address || '');
    const bang = s.lastIndexOf('!');
    const range = bang >= 0 ? s.slice(bang + 1) : s;
    const m = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(range);
    if (!m) return null;
    const col = (/** @type {string} */ l) => l.toUpperCase().split('').reduce((/** @type {number} */ acc, /** @type {string} */ ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
    const first = { col: col(m[1]), row: Number(m[2]) };
    const last = m[3] ? { col: col(m[3]), row: Number(m[4]) } : { ...first };
    return { sheet: bang >= 0 ? s.slice(0, bang).replace(/^'|'$/g, '') : null, first, last };
}

/**
 * The ref a refusal carries. Its id is the browser's own: an item outside
 * the own drive keeps its `drive|item` spelling, so a wizard mark keyed on
 * that id lands. "Outside" is `driveId !== ownDriveId` once the own drive
 * is known (every api call learns it first); before that, a `driveId` on
 * the ref is the client's composite id echoed back.
 * @param {FileRef} file
 * @param {string|null} [ownDriveId]
 */
function refusalRef(file, ownDriveId = null) {
    const id = file && (file.fileId || file.id) || null;
    const driveId = file && file.driveId || null;
    const foreign = !!driveId && (ownDriveId ? driveId !== ownDriveId : file.owned !== true);
    return { provider, fileId: id && foreign ? `${driveId}|${id}` : id };
}

/**
 * @param {DriveItem} item
 * @returns {GraphMarker}
 */
function markerOf(item) {
    return {
        eTag: item.eTag || null,
        cTag: item.cTag || null,
        lastModifiedDateTime: item.lastModifiedDateTime || null,
        size: item.size != null ? Number(item.size) : null,
    };
}

/**
 * @param {{ cTag?: string|null }} a
 * @param {{ cTag?: string|null }} b
 */
function markerEquals(a, b) {
    return !!a && !!b && a.cTag != null && a.cTag === b.cTag;
}

/**
 * `/drive/root:/Documents/Q3` + name → `/Documents/Q3/name`.
 * @param {DriveItem} item
 */
function pathOf(item) {
    const pr = item.parentReference || {};
    const raw = typeof pr.path === 'string' ? pr.path : null;
    if (raw === null) return null;
    const idx = raw.indexOf(':');
    const folder = idx >= 0 ? raw.slice(idx + 1) : '';
    let decoded = folder;
    try { decoded = decodeURIComponent(folder); } catch (err) { fallback('core/dataEngine/sources/spreadsheetFile/providers/oneDriveFormat:pathOf', err); /* keep raw */ }
    return `${decoded.replace(/\/$/, '')}/${item.name || ''}`;
}

/**
 * A driveItem → FileRef. A sharedWithMe entry is a stub whose real data is
 * under `remoteItem`; the ref then points at the remote drive + id.
 * @param {DriveItem} item
 * In documents mode (`accept: 'documents'`, the knowledge-base folder source) a file is
 * kept when the text extractor can read it, and the ref carries its change `marker`. In
 * all mode (`accept: 'all'`, the live folder view) every file is kept, with its documents
 * format or null, and the ref carries its marker too.
 * @param {{ ownDriveId?: string|null, parentId?: string|null, accept?: string|null }} [opts]
 * @returns {FileRef|null} null for anything that is neither a folder nor a spreadsheet (a document, in documents mode)
 */
function toFileRef(item, { ownDriveId = null, parentId = null, accept = null } = {}) {
    if (!item) return null;
    const src = item.remoteItem ? { ...item.remoteItem, name: item.remoteItem.name || item.name } : item;
    if (!src.id) return null;
    const driveId = (src.parentReference && src.parentReference.driveId) || (item.remoteItem ? null : ownDriveId);
    const isFolder = !!src.folder;
    const mimeType = (src.file && src.file.mimeType) || null;
    const all = isAllMode(accept);
    const documents = isDocumentsMode(accept) || all;
    const format = isFolder ? null : (documents ? documentFormatOf({ name: src.name, mimeType }) : formatOf({ name: src.name, mimeType }));
    if (!isFolder && !format && !all) return null;
    return {
        provider,
        fileId: src.id,
        driveId: driveId || null,
        path: pathOf(src),
        name: src.name || '',
        mimeType,
        format,
        size: src.size != null ? Number(src.size) : null,
        modifiedAt: src.lastModifiedDateTime || null,
        etag: src.eTag || null,
        webUrl: src.webUrl || null,
        parentId: (src.parentReference && src.parentReference.id) || parentId || null,
        isFolder,
        owned: !item.remoteItem && !!driveId && driveId === ownDriveId,
        ...(documents ? { marker: markerOf(src) } : {}),
    };
}

/**
 * The page size a listing asks for: the caller's (capped), else the mode's default.
 * @param {string|null|undefined} accept
 * @param {number|null} pageSize
 */
function pageTop(accept, pageSize) {
    if (pageSize && pageSize > 0) return Math.min(pageSize, MAX_PAGE_SIZE);
    return isDocumentsMode(accept) || isAllMode(accept) ? DOCUMENTS_PAGE_SIZE : PAGE_SIZE;
}

/**
 * Read a Graph error body → { code, message } (both may be empty).
 * @param {Response} res
 */
async function graphError(res) {
    const text = await res.text().catch(/** @returns {string} */ () => '');
    try {
        const j = JSON.parse(text);
        return { code: (j.error && j.error.code) || null, message: (j.error && j.error.message) || text };
    } catch (_) {
        return { code: null, message: text };
    }
}

/**
 * The value a workbook cell is written as: serials for dates, "" to clear (null = "leave as is" in Graph).
 * @param {unknown} value
 * @param {string} type
 */
function workbookValue(value, type) {
    if (value === null || value === undefined || value === '') return '';
    switch (type) {
        case 'number':
        case 'date':
        case 'datetime': {
            const n = Number(value);
            return Number.isFinite(n) ? /** @type {number} */ (n) : String(value);
        }
        case 'bool':
            return value === true || value === 'true' || value === 1;
        default:
            return String(value);
    }
}

/**
 * Must this cell be typed Text before the value lands? Excel's Range.values
 * parses a string starting with = + - @ (or a tab / CR) as a formula — the
 * one rule every writer shares (cells.formulaShaped): only text-shaped
 * columns; a number column's -5 is a number.
 * @param {unknown} value
 * @param {string} type
 */
function needsTextFormat(value, type) {
    return formulaShaped(value, type);
}

/**
 * The number format a written cell needs: dates render their serial; a formula-shaped text is pinned as Text.
 * @param {string} type
 * @param {unknown} value
 */
function workbookFormat(type, value) {
    if (type === 'date') return 'yyyy-mm-dd';
    if (type === 'datetime') return 'yyyy-mm-dd hh:mm';
    if (needsTextFormat(value, type)) return '@';
    return null;
}

module.exports = {
    provider, oauthProvider, integrationAppIds,
    PAGE_SIZE, ITEM_SELECT, PROBE_SELECT, SIMPLE_UPLOAD_MAX, UPLOAD_CHUNK, DOWNLOAD_TIMEOUT_MS,
    DOWNLOAD_MAX_REDIRECTS, DRIVE_CONTENT_HOSTS, isDriveContentUrl,
    DATE_FORMAT_RE, TIME_FORMAT_RE,
    colLetter, parseAddress, refusalRef, markerOf, markerEquals, pathOf, toFileRef, graphError, pageTop, MAX_PAGE_SIZE,
    workbookValue, needsTextFormat, workbookFormat,
};
