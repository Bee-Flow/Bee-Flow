/**
 * Differential: the port and the web's sideFile/fileVersions.ts read the same
 * messages into the same versions. When this fails the web side changed:
 * update fileVersions.ts.
 */

import { loadWebModule } from '@/shared/testing/webModule';

import { attachmentKey, fileVersionsOf, isPreviewableName, isRestorable, libraryVersionOfKey, storageFileUrl, storageKeyOfUrl } from './fileVersions';
import type { ChatMessage } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const web: any = loadWebModule('components/chat/sideFile/fileVersions.ts');

const KEY = (n: string) => `users/u1/chat/${n}`;
const upload = (name: string, key = KEY(name)): ChatMessage => ({ id: 'u', role: 'user', content: '', attachments: [{ name, storageKey: key }] });
const card = (name: string, version: number, extra: Record<string, unknown> = {}) => ({
    name,
    url: `/api/storage/file/${encodeURIComponent(KEY(`${name}-${version}`))}`,
    officeOf: { name, version, storageKey: KEY(`${name}-${version}`), ...extra },
});
const answer = (...files: unknown[]): ChatMessage => ({ id: 'a', role: 'assistant', content: '', files: files as ChatMessage['files'] });

const CHATS: { messages: ChatMessage[]; names: string[] }[] = [
    { messages: [], names: ['a.docx'] },
    { messages: [upload('a.docx'), answer(card('a.docx', 2)), answer(card('a.docx', 3))], names: ['a.docx', 'A.DOCX'] },
    { messages: [upload('a.docx'), answer(card('b.docx', 2, { line: 'a.docx' }))], names: ['a.docx', 'b.docx'] },
    {
        messages: [upload('q.xlsx'), answer(card('q.pdf', 1, { derivedFrom: { name: 'q.xlsx', version: 1 } }))],
        names: ['q.pdf', 'q.xlsx'],
    },
    {
        messages: [upload('q.xlsx'), answer({ ...card('q.pdf', 1, { derivedFrom: { name: 'q.xlsx', version: 1 } }), source: 'office_edit' })],
        names: ['q.pdf'],
    },
    { messages: [answer({ name: 'old.pptx', url: '/api/storage/file/users%2Fu1%2Fold.pptx' })], names: ['old.pptx'] },
    { messages: [{ id: 'u', role: 'user', content: '', attachments: [{ name: 'x.pdf', url: '/api/storage/file/users%2Fu1%2Fx.pdf' }] }], names: ['x.pdf'] },
];

describe.each(CHATS.map((c, i) => [i, c] as const))('chat %i', (_i, { messages, names }) => {
    it.each(names)('lists the versions of %s as the web does', (name) => {
        const mine = fileVersionsOf(messages, name);
        const theirs = (web.fileVersionsOf(messages, name) as { name: string; version: number; key: string; origin?: string }[])
            .map(({ name: n, version, key, origin }) => ({ name: n, version, key, ...(origin ? { origin } : {}) }));
        expect(mine).toEqual(theirs);
    });
});

it('reads keys, names and restorability as the web does', () => {
    for (const url of ['/api/storage/file/users%2Fu1%2Fa.docx?name=x', '/other/a', '', undefined, '/api/storage/file/%E0%A4%A']) {
        expect(storageKeyOfUrl(url)).toBe(web.storageKeyOfUrl(url));
    }
    for (const att of [null, {}, { storageKey: 'k' }, { url: '/api/storage/file/a%2Fb' }]) expect(attachmentKey(att as never)).toBe(web.attachmentKey(att));
    for (const name of ['a.PDF', 'a.docx', 'a.png', 'a.xlsm', undefined]) expect(isPreviewableName(name)).toBe(web.isPreviewableName(name));
    for (const key of ['users/u/library/d1/v3-report.docx', 'users/u/library/d1/x', 'users/u/chat/a/b/c']) {
        expect(libraryVersionOfKey(key)).toEqual(web.libraryVersionOfKey(key));
    }
    for (const stored of ['users/u1/chat/a b.docx', 'users/u1/x/ä&?.pdf']) expect(storageFileUrl(stored)).toBe(web.storageFileUrl(stored));
    for (const step of [null, { origin: 'source' }, { origin: 'upload' }, {}]) expect(isRestorable(step as never)).toBe(web.isRestorable(step));
});
