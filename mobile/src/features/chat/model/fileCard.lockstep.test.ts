/**
 * Differential: a file card's labels, saved name and download path against the
 * web's own functions. When this fails the web side changed: update fileCard.ts.
 */

import { loadWebFunctions, loadWebModule } from '@/shared/testing/webModule';

import { badgeVersion, chatFileDownloadPath, downloadNameFor, madeFromLabel } from './fileCard';
import type { GeneratedFile } from './types';

const t = (_key: string, fallback: string, params?: Record<string, unknown>) =>
    fallback.replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? `{${name}}`));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const download: any = loadWebModule('components/chat/MessageItem/chatFileDownload.ts');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const groups: any = loadWebFunctions('components/chat/MessageItem/fileCardGroups.ts', ['downloadNameFor']);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const card: any = loadWebFunctions('components/chat/MessageItem/FileCard.tsx', ['copiedFrom', 'madeFromLabel']);

const KEY = encodeURIComponent('users/u1/chat/a.docx');
const FILES: GeneratedFile[] = [
    {},
    { name: 'a.docx', url: `/api/storage/file/${KEY}` },
    { name: 'a.docx', url: `/api/storage/file/${KEY}`, documentId: 'd 1', builtVersion: 'abc' },
    { name: 'a.docx', url: 'https://elsewhere.example/a.docx', documentId: 'd1' },
    { name: 'b.docx', url: `/api/storage/file/${KEY}?x=1`, officeOf: { name: 'b.docx', version: 2 } },
    { name: 'b.docx', officeOf: { name: 'b.docx', version: 3, derivedFrom: { name: 'a.docx', version: 2 } } },
    { name: 'b.docx', officeOf: { name: 'a.docx', version: 3, derivedFrom: { name: 'a.docx', version: 2 } } },
    { name: 'b.docx', officeOf: { name: 'b.docx', version: 3, derivedFrom: { name: 'a.docx' } } },
];

it.each(FILES.map((f, i) => [i, f] as const))('card %i reads as the web reads it', (_i, file) => {
    for (const saveAs of [undefined, 'a (version 1).docx']) {
        expect(chatFileDownloadPath(file, saveAs)).toBe(download.chatFileDownloadPath(file, saveAs));
    }
    expect(madeFromLabel(file, t)).toBe(card.madeFromLabel(file, t));
    // The web's badge is an arrow constant: the same rule, on the web's own copiedFrom.
    expect(badgeVersion(file)).toBe(typeof file.officeOf?.version === 'number' && !card.copiedFrom(file) ? file.officeOf.version : null);
});

it('names an older version as the web does', () => {
    const suffix = (v: number) => `version ${v}`;
    for (const [name, version, newest] of [['Letter.docx', 2, 3], ['Letter.docx', 3, 3], ['Letter', 1, 2], ['.hidden', 1, 2], ['a.docx', null, 3], ['a.docx', 1, null]] as const) {
        expect(downloadNameFor(name, version, newest, suffix)).toBe(groups.downloadNameFor(name, version, newest, suffix));
    }
});
