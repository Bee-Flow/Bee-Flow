/**
 * Store the result of a find/replace on one slot of a document (document_edit).
 *
 * The snippet is the guard: when the version moved on meanwhile (a second edit in the same round, a person
 * typing), the snippet is applied once more to the newer text and stored on top of it. Only when it does not
 * match there does the caller hear about it, with the nearest text (core/text/findReplace.js).
 */

interface Doc { versionId?: string | null; bodyHtml?: string | null; css?: string | null }
type Change = { content: string; message: string } | { error: string };
type Stored = { updated: unknown; message: string } | { error: string };

export interface EditStoreDeps {
    documentStore: {
        getDocument(id: string, userId: string): Promise<Doc | null>;
        updateDocument(id: string, userId: string, changes: Record<string, unknown>, options?: { strictPictures?: boolean }): Promise<unknown>;
    };
    documentId: string;
    userId: string;
    doc: Doc;
    field: 'bodyHtml' | 'css';
    /** The find/replace as a function of the slot's text. */
    edit: (text: string) => Change;
    /** The version the model says it read; the document's own when it said none. */
    expectedVersionId?: string | null;
    /** What marks the version as the AI's (source, summary, contributors). */
    revision: Record<string, unknown>;
}

const isKnown = (e: unknown): e is { errorClass: string; message: string } => {
    const cls = (e as { errorClass?: string } | null)?.errorClass;
    return cls === 'document_too_large' || cls === 'document_conflict' || cls === 'document_picture_unusable';
};

export async function storeFindReplace(d: EditStoreDeps): Promise<Stored> {
    let current = d.doc;
    for (let attempt = 0; ; attempt++) {
        const out = d.edit(current[d.field] || '');
        if ('error' in out) return out;
        const expectedVersionId = attempt ? current.versionId : d.expectedVersionId || current.versionId;
        try {
            // A picture the AI may not use stops the edit (stores/document/documentPictures.mts).
            const updated = await d.documentStore.updateDocument(d.documentId, d.userId, { [d.field]: out.content, expectedVersionId, ...d.revision }, { strictPictures: true });
            return { updated, message: out.message };
        } catch (e) {
            if (!isKnown(e)) throw e;
            if (e.errorClass !== 'document_conflict' || attempt) return { error: e.message };
            current = (await d.documentStore.getDocument(d.documentId, d.userId)) || current;
        }
    }
}
