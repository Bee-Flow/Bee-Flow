// The bytes of a PDF card in the chat (document_download format "pdf"): what its Download gives, through
//   GET /api/studio-documents/:id/chat-file?file=<key>&name=<name>&built=<fingerprint>
// (server/routes/studioDocuments/chatFile.mts): the PDF as built while its Documents copy is unchanged, a fresh
// render after. Asked for once per card and kept.
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../typedRequest';

export interface ChatFilePdfTarget {
    documentId: string;
    /** The stored PDF's key (the card's url names it). */
    key: string;
    name?: string;
    built?: string;
}

export type LoadChatFilePdf = (target: ChatFilePdfTarget) => Promise<Blob>;

/** The PDF of a card. A refusal throws. */
async function fetchChatFilePdf(target: ChatFilePdfTarget): Promise<Blob> {
    const query = new URLSearchParams({ file: target.key });
    if (target.name) query.set('name', target.name);
    if (target.built) query.set('built', target.built);
    const res = await apiFetch('GET /api/studio-documents/{id}/chat-file', { params: { id: target.documentId }, query });
    if (!res.ok) throw new Error(`pdf ${res.status}`);
    return res.blob();
}

/** The PDF of a card once `target` is given (the card is near the screen); `load` is replaceable for a test. */
export function useChatFilePdf(target: ChatFilePdfTarget | null, load: LoadChatFilePdf = fetchChatFilePdf) {
    return useQuery<Blob, Error>({
        queryKey: ['chat-file-pdf', target?.documentId ?? '', target?.key ?? '', target?.built ?? ''],
        queryFn: () => load(target as ChatFilePdfTarget),
        enabled: !!target,
        staleTime: Infinity,
        retry: false,
    });
}
