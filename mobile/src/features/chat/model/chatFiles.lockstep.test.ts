/**
 * Differential: the port and the web's sources/chatFileList.ts list the same
 * rows, with the same versions, for the same messages. When this fails the web
 * side changed: update chatFiles.ts.
 */

import { loadWebModule } from '@/shared/testing/webModule';

import { chatFileRows } from './chatFiles';
import type { ChatMessage } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const web: any = loadWebModule('components/chat/sources/chatFileList.ts', {
    // What an upload could be read as, and the page's address helper, are not part of the rows compared here.
    deriveChatSources: () => [],
    resolveUrl: (u: unknown) => u,
    fileKindOf: () => 'file',
});

const K = (n: string) => `users/u1/chat/${n}`;
const upload = (name: string, at: string, type = 'application/pdf'): ChatMessage => ({
    id: `u-${name}`, role: 'user', content: '', createdAt: at,
    attachments: [{ name, mimeType: type, storageKey: K(name), url: `/api/storage/file/${encodeURIComponent(K(name))}` }],
});
const card = (name: string, version: number, extra: Record<string, unknown> = {}) => ({
    name, kind: 'word', url: `/api/storage/file/${encodeURIComponent(K(`${name}-${version}`))}`, documentId: 'd1',
    officeOf: { name, version, storageKey: K(`${name}-${version}`), ...extra },
});
const answer = (at: string, files: unknown[], extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: `a-${at}`, role: 'assistant', content: '', createdAt: at, files: files as ChatMessage['files'], ...extra });

/** The web names the time of a stored message `timestamp` and an attachment's kind `type`; the phone's reader says `createdAt` and `mimeType`. */
const forWeb = (messages: ChatMessage[]) =>
    messages.map((m) => ({ ...m, timestamp: m.createdAt, attachments: m.attachments?.map((a) => ({ ...a, type: a.mimeType })) }));

const CHATS: ChatMessage[][] = [
    [],
    [upload('a.docx', '2026-12-01'), answer('2026-12-02', [card('a.docx', 2)]), answer('2026-12-03', [card('a.docx', 3)])],
    [upload('a.docx', '2026-12-01'), answer('2026-12-02', [card('a.docx', 2)]), answer('2026-12-03', [card('a.docx', 3)], { fileRestore: { from: 1 } })],
    [upload('q.xlsx', '2026-12-01'), answer('2026-12-02', [card('q.pdf', 1, { derivedFrom: { name: 'q.xlsx', version: 1 } })])],
    [upload('p.png', '2026-12-01', 'image/png'), upload('a.docx', '2026-12-02'), answer('2026-12-03', [card('b.docx', 2, { line: 'a.docx' })])],
    [answer('2026-12-02', [{ name: 'built.pptx', url: '/api/storage/file/users%2Fu1%2Fbuilt.pptx', webUrl: 'https://nc.example/f' }])],
];

interface Row { id: string; name: string; group: string; madeFrom: string | null; derived: string[]; versions: unknown[]; previewable: boolean; documentId?: string }
const shape = (r: Row) => ({
    id: r.id, name: r.name, group: r.group, madeFrom: r.madeFrom, derived: r.derived, versions: r.versions, previewable: r.previewable, documentId: r.documentId,
});

it.each(CHATS.map((c, i) => [i, c] as const))('lists the files of chat %i as the web does', (_i, messages) => {
    const mine = chatFileRows(messages).map(shape);
    const theirs = (web.chatFileList(forWeb(messages)).rows as Row[]).map(shape);
    expect(mine).toEqual(theirs);
});
