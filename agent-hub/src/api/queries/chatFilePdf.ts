// The bytes of a PDF card in the chat. A PDF the chat made (document_download format "pdf"): what its Download gives,
// through
//   GET /api/studio-documents/:id/chat-file?file=<key>&name=<name>&built=<fingerprint>
// (server/routes/studioDocuments/chatFile.mts): the PDF as built while its Documents copy is unchanged, a fresh
// render after. A PDF from Documents put into the chat (Bewerken, "Ask Bee"): that version of the library file,
//   GET /api/studio-documents/:id/file/download?version=<n>
// Asked for once per card and kept.
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../typedRequest';

export type ChatFilePdfTarget =
    | {
        documentId: string;
        /** The stored PDF's key (the card's url names it). */
        key: string;
        name?: string;
        built?: string;
    }
    | {
        /** A library file: its document and the version the card shows. */
        documentId: string;
        libraryVersion: number;
    };

export type LoadChatFilePdf = (target: ChatFilePdfTarget) => Promise<Blob>;

/** The PDF of a card. A refusal throws. */
async function fetchChatFilePdf(target: ChatFilePdfTarget): Promise<Blob> {
    const res = 'libraryVersion' in target
        ? await apiFetch('GET /api/studio-documents/{id}/file/download', { params: { id: target.documentId }, query: { version: target.libraryVersion } })
        : await apiFetch('GET /api/studio-documents/{id}/chat-file', { params: { id: target.documentId }, query: chatFileQuery(target) });
    if (!res.ok) throw new Error(`pdf ${res.status}`);
    return res.blob();
}

function chatFileQuery(target: { key: string; name?: string; built?: string }): URLSearchParams {
    const query = new URLSearchParams({ file: target.key });
    if (target.name) query.set('name', target.name);
    if (target.built) query.set('built', target.built);
    return query;
}

/** What tells two cards' PDFs apart. */
function keyOf(target: ChatFilePdfTarget | null): string[] {
    if (!target) return ['', '', ''];
    return 'libraryVersion' in target ? [target.documentId, 'library', String(target.libraryVersion)] : [target.documentId, target.key, target.built ?? ''];
}

/** The PDF of a card once `target` is given (the card is near the screen); `load` is replaceable for a test. */
export function useChatFilePdf(target: ChatFilePdfTarget | null, load: LoadChatFilePdf = fetchChatFilePdf) {
    return useQuery<Blob, Error>({
        queryKey: ['chat-file-pdf', ...keyOf(target)],
        queryFn: () => load(target as ChatFilePdfTarget),
        enabled: !!target,
        staleTime: Infinity,
        retry: false,
    });
}
