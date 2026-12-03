// The person's Word templates (/api/templates): a .docx with {{fields}} that is filled in as a real Word file. The
// list carries each template's form fields as the server reads them from its tags (text, lists, yes/no choices).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { logger } from '../../utils/logger';
import { apiFetch, apiJson, apiRequest } from '../typedRequest';

interface WordColumn { key: string; help: string }
export type WordField =
    | { kind: 'text'; key: string; help: string }
    | { kind: 'list'; key: string; help: string; columns: WordColumn[] }
    | { kind: 'yesno'; key: string; help: string };

export interface WordTemplate {
    id: string;
    name: string;
    fileName?: string;
    description?: string;
    instructions?: string;
    knowledgeBaseIds?: string[];
    createdAt?: string | null;
    updatedAt?: string | null;
    fields?: WordField[];
}

/**
 * Whether this person sees Word templates at all: they are behind the templates beta feature (as /api/templates is)
 * and the operator's ENABLE_TEMPLATES switch. The person's beta features come with their session (/auth/my-permissions).
 */
export function mayUseWordTemplates(user: { betaFeatures?: unknown; featureFlags?: object | null } | null | undefined): boolean {
    const flags = user?.featureFlags as { templates?: unknown } | null | undefined;
    return !!user && flags?.templates !== false && Array.isArray(user.betaFeatures) && user.betaFeatures.includes('templates');
}

const wordKeys = { all: ['word-templates'] as const, one: (id: string) => ['word-templates', id] as const };

/** The caller's own Word templates; off while `enabled` is false (the operator switched Word templates off). */
export function useWordTemplates(enabled = true) {
    return useQuery<WordTemplate[], Error>({
        queryKey: wordKeys.all,
        enabled,
        queryFn: async () => ((await apiJson('GET /api/templates')) as { templates?: WordTemplate[] }).templates ?? [],
    });
}

/** One template with everything it holds (instructions, knowledge bases), for editing. */
export function useWordTemplate(id: string | null) {
    return useQuery<WordTemplate, Error>({
        queryKey: wordKeys.one(id || ''),
        enabled: !!id,
        queryFn: async () => ((await apiJson('GET /api/templates/{id}', { params: { id: id || '' } })) as { template: WordTemplate }).template,
    });
}

/** The filled-in file, as the browser receives it: its bytes and the name it is saved under. */
export interface FilledWordFile { blob: Blob; fileName: string }

/** A percent-encoded file name, or null when it is not valid encoding (the header's plain name is used then). */
function decodedName(encoded: string): string | null {
    try {
        return decodeURIComponent(encoded);
    } catch (e) {
        logger.debug('[wordTemplates] file name not decodable, the plain one is used', e);
        return null;
    }
}

/** The name a Content-Disposition header gives, else the template's file name with "_filled". */
function fileNameOf(res: Response, template: Pick<WordTemplate, 'fileName' | 'name'>): string {
    const header = res.headers.get('content-disposition') || '';
    const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
    const decoded = star ? decodedName(star[1]) : null;
    if (decoded) return decoded;
    const plain = /filename="?([^";]+)"?/i.exec(header);
    if (plain) return plain[1];
    return `${(template.fileName || template.name || 'document').replace(/\.docx$/i, '')}_filled.docx`;
}

export function useFillWordTemplate() {
    return useMutation<FilledWordFile, Error, { template: WordTemplate; values: Record<string, unknown> }>({
        mutationFn: async ({ template, values }) => {
            const res = await apiRequest('POST /api/templates/{id}/fill', { params: { id: template.id }, body: { values } });
            return { blob: await res.blob(), fileName: fileNameOf(res, template) };
        },
    });
}

export function useUploadWordTemplate() {
    const qc = useQueryClient();
    return useMutation<WordTemplate, Error, { file: File; findFields: boolean }>({
        mutationFn: async ({ file, findFields }) => {
            const form = new FormData();
            form.append('file', file);
            form.append('name', file.name.replace(/\.docx$/i, ''));
            // Bee also looks for fields in the text and marks them in the file (in the background), unless asked not to.
            if (!findFields) form.append('skipAutoParameterize', 'true');
            const res = await apiRequest('POST /api/templates/upload', { init: { body: form } });
            return ((await res.json()) as { template: WordTemplate }).template;
        },
        onSuccess: () => qc.invalidateQueries({ queryKey: wordKeys.all }),
    });
}

export function useUpdateWordTemplate() {
    const qc = useQueryClient();
    return useMutation<unknown, Error, { id: string; name?: string; instructions?: string; knowledgeBaseIds?: string[] }>({
        mutationFn: ({ id, ...body }) => apiRequest('PUT /api/templates/{id}', { params: { id }, body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: wordKeys.all }),
    });
}

export function useDeleteWordTemplate() {
    const qc = useQueryClient();
    return useMutation<unknown, Error, string>({
        mutationFn: (id) => apiRequest('DELETE /api/templates/{id}', { params: { id } }),
        onSuccess: () => qc.invalidateQueries({ queryKey: wordKeys.all }),
    });
}

/** The template's own .docx, as uploaded (or as Bee marked its fields). */
export async function downloadWordTemplateFile(template: WordTemplate): Promise<FilledWordFile | null> {
    const res = await apiFetch('GET /api/templates/{id}/download', { params: { id: template.id } });
    if (!res.ok) return null;
    return { blob: await res.blob(), fileName: template.fileName || `${template.name}.docx` };
}
