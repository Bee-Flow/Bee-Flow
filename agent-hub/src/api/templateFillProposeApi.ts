/**
 * "Let Bee fill in from a source" on the fill-in form of a document made from
 * a template: Bee reads a meeting or another document the person may open and
 * proposes values for the empty fields. Nothing is saved by this call; the
 * form saves a proposal only once the person confirms it (PUT /values).
 *
 *   POST /api/studio-documents/:id/values/propose   { source: { kind: 'meeting' | 'document', id } }
 *        → { source: { kind, name }, proposals: [{ key, value }] }
 */
import { apiClient } from './client';

export type FillSourceKind = 'meeting' | 'document';
export interface FillProposal { key: string; value: unknown }
export interface FillProposals { source: { kind: FillSourceKind; name: string }; proposals: FillProposal[] }

export async function proposeFromSource(documentId: string, source: { kind: FillSourceKind; id: string }): Promise<FillProposals> {
    const out = await apiClient.post<FillProposals>(`/api/studio-documents/${encodeURIComponent(documentId)}/values/propose`, { source });
    return { source: out?.source ?? { kind: source.kind, name: '' }, proposals: Array.isArray(out?.proposals) ? out.proposals : [] };
}
