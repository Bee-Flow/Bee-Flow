/**
 * "Ask Bee" about a document: a new regular chat with the document beside
 * it. The chat screen takes `doc=<id>` and sends it as `sidePanelDocument` on
 * every turn; the server keeps a panel kind only for a notebook, so only a
 * notebook adds `docKind=notebook` and a page or a deck goes by its id alone.
 * A real file goes another way: the server puts it into a chat of its own
 * (POST /:id/file/chat), which then opens at /chat/<id>.
 */

export type ChatDocKind = 'notebook';

export const chatDocKindOf = (docType: string): ChatDocKind | null => (docType === 'notebook' ? 'notebook' : null);

/** The new chat with this document beside it. */
export function askBeeRoute(doc: { id: string; docType: string }): string {
    const kind = chatDocKindOf(doc.docType);
    const base = `/chat/new?doc=${encodeURIComponent(doc.id)}`;
    return kind ? `${base}&docKind=${kind}` : base;
}

export const chatRoute = (conversationId: string): string => `/chat/${encodeURIComponent(conversationId)}`;
