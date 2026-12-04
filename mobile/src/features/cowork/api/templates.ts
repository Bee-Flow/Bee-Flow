/**
 * Templates from the caller's organisation (server routes/coworkTemplateRoutes.js): list them, start a new task of the
 * caller's from one (paused, its plan not approved: it runs nothing), and save one's own task as a template.
 */

import { api } from '@/core/api/client';
import { field, pick, shapeListOf } from '@/core/api/contract';

export interface CoworkTemplate {
    id: string;
    title: string;
    brief: string;
    repeatInterval: string | null;
    hasPlan: boolean;
}

const readList: (raw: unknown) => CoworkTemplate[] = shapeListOf({
    id: field.str(''),
    title: field.str(''),
    brief: field.str(''),
    repeatInterval: field.strOrNull,
    hasPlan: field.bool(false),
});

export async function listTemplates(signal?: AbortSignal): Promise<CoworkTemplate[]> {
    return readList(pick(await api.get<unknown>('/api/cowork/templates', { signal }), 'templates')).filter((t) => t.id);
}

/** The new task: its id, and whether the template's plan came along (unapproved). */
export async function startFromTemplate(id: string): Promise<{ itemId: string; planAttached: boolean }> {
    const answer = await api.post<unknown>(`/api/cowork/templates/${encodeURIComponent(id)}/use`, {});
    return { itemId: field.str('')(pick(pick(answer, 'item'), 'id')), planAttached: pick(answer, 'planAttached') === true };
}

export async function saveAsTemplate(id: string): Promise<void> {
    await api.post(`/api/cowork/${encodeURIComponent(id)}/save-as-template`, {});
}
