// The lists "@" offers by name beyond the "+" menu's rows: the person's skills and their documents. Asked only once an
// "@" is typed, from the same cached answers the Skills popover and the document picker read.
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
import { useSkillsQuery } from '@/api/queries/skills';

export interface MentionDocument { id: string; name: string; docType?: string }
export interface MentionSkill { id: string; name: string; agentOnly?: boolean }

/** The documents the picker lists first (its query, without a search term), so both share one answer. */
function useMentionDocuments(enabled: boolean): MentionDocument[] {
    const list = useQuery<MentionDocument[], Error>({
        queryKey: ['chat-document-picker', ''],
        enabled,
        queryFn: async ({ signal }) => {
            const body = await apiClient.get<{ documents?: MentionDocument[] }>('/api/studio-documents', {
                signal, query: { kind: 'document', sort: 'updated', limit: 50 },
            });
            return Array.isArray(body?.documents) ? body!.documents! : [];
        },
    });
    return list.data ?? [];
}

/** Skills and documents for "@", each asked only where it is offered and once the text holds an "@". */
export function useMentionSources(typing: boolean, want: { skills: boolean; documents: boolean }): { skills: MentionSkill[]; documents: MentionDocument[] } {
    const skills = useSkillsQuery(typing && want.skills);
    const documents = useMentionDocuments(typing && want.documents);
    return { skills: want.skills ? (skills.data ?? []) as MentionSkill[] : [], documents: want.documents ? documents : [] };
}
