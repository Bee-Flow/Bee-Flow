/**
 * Has the Documents copy of a chat file changed since the file was built?
 *
 * A Word document, workbook or deck built in a chat is a file in storage and a document in Documents. The card's
 * Download serves the file as built while the document is as built (a workbook's file has number formats and
 * conditional formatting that an export from the editor cannot carry), and the export of the document once it was
 * edited (by the person or by the AI). `builtVersion` is what tells the two apart: a fingerprint of the document at the
 * moment the tool finished, kept on the card.
 *
 *   - a workbook: its tabs (ids and names), the raw cells of every tab and its charts. The cells live in datatables,
 *     so the document's own version does not move when a cell changes;
 *   - any other document: the content hash of the store (name, type, body, css, settings), the one that decides
 *     whether a save writes a new revision.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface FingerprintDoc { id?: string; userId?: string; docType?: string; settings?: Record<string, unknown> | null; [key: string]: unknown }

export interface FingerprintDeps {
    readSheet: (ownerUserId: string, datatableId: string) => Promise<{ cells?: Record<string, unknown> }>;
    tabsOf: (doc: FingerprintDoc) => { id: string; name: string; datatableId: string }[];
    contentHash: (doc: FingerprintDoc) => string;
}

const realDeps = (): FingerprintDeps => ({
    readSheet: (owner, table) => (nodeRequire('./sheetCells') as { readSheet: FingerprintDeps['readSheet'] }).readSheet(owner, table),
    tabsOf: (doc) => (nodeRequire('../../stores/lib/sheetDocument') as { sheetTabsOf: FingerprintDeps['tabsOf'] }).sheetTabsOf(doc),
    contentHash: (doc) => (nodeRequire('../../stores/lib/documentText') as { contentHash: FingerprintDeps['contentHash'] }).contentHash(doc),
});

/** The fingerprint of a document as it currently stands. */
export async function documentFingerprint(doc: FingerprintDoc, over: Partial<FingerprintDeps> = {}): Promise<string> {
    const deps = { ...realDeps(), ...over };
    if (doc.docType !== 'spreadsheet') return deps.contentHash(doc);
    const tabs: unknown[] = [];
    for (const tab of deps.tabsOf(doc)) {
        const { cells } = await deps.readSheet(String(doc.userId), tab.datatableId);
        const sorted = Object.keys(cells || {}).sort().map((ref) => [ref, (cells as Record<string, unknown>)[ref]]);
        tabs.push([tab.id, tab.name, sorted]);
    }
    const sheet = (doc.settings?.sheet ?? {}) as { charts?: unknown };
    return createHash('sha256').update(JSON.stringify([tabs, sheet.charts ?? []])).digest('hex').slice(0, 32);
}

export interface VersionDeps {
    getDocument: (documentId: string, userId: string) => Promise<FingerprintDoc | null>;
    fingerprint: (doc: FingerprintDoc) => Promise<string>;
    warn: (message: string) => void;
}

const realVersionDeps = (): VersionDeps => ({
    getDocument: (id, userId) => (nodeRequire('../../stores/documentStore') as { getDocument: VersionDeps['getDocument'] }).getDocument(id, userId),
    fingerprint: (doc) => documentFingerprint(doc),
    warn: (message) => (nodeRequire('../../telemetry/log') as { warn: (m: string) => void }).warn(message),
});

/**
 * Put `builtVersion` on the card of a tool result whose file has a copy in Documents. The result is returned as it is
 * when there is no such card, or when the copy cannot be read (the card then always downloads the export).
 */
export async function withBuiltVersion<T>(result: T, userId: string, over: Partial<VersionDeps> = {}): Promise<T> {
    const card = (result as { file?: { documentId?: unknown; officeOf?: unknown } } | null | undefined)?.file;
    if (!card || typeof card !== 'object' || card.officeOf || typeof card.documentId !== 'string' || !userId) return result;
    const deps = { ...realVersionDeps(), ...over };
    try {
        const doc = await deps.getDocument(card.documentId, userId);
        if (doc) (card as Record<string, unknown>).builtVersion = await deps.fingerprint(doc);
    } catch (e) {
        deps.warn(`[chatFileVersion] the copy of a chat file could not be fingerprinted: ${(e as Error)?.message}`);
    }
    return result;
}
