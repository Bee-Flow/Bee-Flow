// A local chunk and a search-service result both name documents with text.
// Only canonical UUIDs can match documents.id::text, irrespective of case.
type Chunk = { document_id?: unknown };
type DocumentRow = { id: string };
type Read = (sql: string, params: string[][]) => Promise<DocumentRow[]>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function documentIds(chunks: readonly Chunk[]): string[] {
    const ids = new Set<string>();
    for (const chunk of chunks) {
        const id = chunk?.document_id;
        if (typeof id === 'string' && UUID.test(id)) ids.add(id.toLowerCase());
    }
    return [...ids];
}

// Scope by the already authorised KBs and keep the indexed UUID column bare.
// The caller chooses its existing transaction or pool and handles DB failures.
export async function candidateDocuments(read: Read, kbIds: string[], chunks: readonly Chunk[]): Promise<DocumentRow[]> {
    const ids = documentIds(chunks);
    if (!ids.length || !kbIds.length) return [];
    return read('SELECT id::text FROM documents WHERE knowledge_base_id = ANY($1::uuid[]) AND id = ANY($2::uuid[])',
        [kbIds, ids]);
}

export function keepDocument(rows: DocumentRow[]) {
    const valid = new Set(rows.map(row => row.id.toLowerCase()));
    return (chunk: Chunk) => !chunk.document_id || valid.has(String(chunk.document_id).toLowerCase());
}
