// A chat with files, for the tests of the Files menu and overview: an upload changed twice and rebuilt as a PDF,
// a deck the chat made, a picture the person attached and one the chat made.
import type { ChatMessage } from '@/hooks/useChatEngine/types';
import { storageFileUrl } from '../sideFile/fileVersions';

const KIND: Record<string, string> = { docx: 'word', pptx: 'presentation', xlsx: 'spreadsheet', pdf: 'pdf' };
const ext = (name: string) => name.slice(name.lastIndexOf('.') + 1);
export const keyOf = (name: string, version: number) => `users/u1/office/v${version}-${name}`;

/** The card of a stored version of a file. */
export function versionCard(name: string, version: number, extra: Record<string, unknown> = {}, officeOf: Record<string, unknown> = {}) {
    const key = keyOf(name, version);
    return {
        kind: KIND[ext(name)] ?? 'file', name, url: storageFileUrl(key), source: 'office_edit',
        officeOf: { name, version, storageKey: key, ...officeOf }, ...extra,
    };
}

export const upload = (name: string, extra: Record<string, unknown> = {}) => {
    const key = `users/u1/uploads/${name}`;
    return { name, type: 'application/octet-stream', storageKey: key, url: storageFileUrl(key), read: { state: 'read' }, ...extra };
};

export const user = (id: string, attachments: unknown[] = [], at?: string): ChatMessage => ({ id, role: 'user', content: 'x', attachments, ...(at ? { timestamp: at } : {}) });
export const answer = (id: string, extra: Partial<ChatMessage> = {}, at?: string): ChatMessage => ({ id, role: 'assistant', content: 'y', ...extra, ...(at ? { timestamp: at } : {}) });

export const OFFER = 'Offerte.docx';
export const OFFER_PDF = 'Offerte (nieuwe opmaak).pdf';
export const DECK = 'Plan.pptx';

/** The chat: Offerte.docx v1 (upload) → v2 → v3, its PDF made from v3, Plan.pptx made by the chat, two pictures. */
export function filesChat(): ChatMessage[] {
    return [
        user('u1', [upload(OFFER)], '2026-12-03T10:12:00'),
        answer('a1', { files: [versionCard(OFFER, 2, {}, { derivedFrom: { name: OFFER, version: 1 } })] }, '2026-12-03T10:30:00'),
        answer('a2', { files: [versionCard(OFFER, 3, {}, { derivedFrom: { name: OFFER, version: 2 } })] }, '2026-12-03T10:42:00'),
        answer('a3', { files: [versionCard(OFFER_PDF, 1, { source: 'document_download', kind: 'pdf' }, { derivedFrom: { name: OFFER, version: 3 } })] }, '2026-12-03T10:50:00'),
        answer('a4', { images: [{ url: storageFileUrl('users/u1/img/bee-1.png'), filename: 'bee-1.png', mimeType: 'image/png' }] }),
        user('u2', [{ name: 'logo.png', type: 'image/png', url: storageFileUrl('users/u1/uploads/logo.png') }]),
        answer('a5', { files: [versionCard(DECK, 1, { source: 'create_presentation' })] }, '2026-12-03T11:05:00'),
    ];
}
