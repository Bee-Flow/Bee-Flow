import { describe, expect, it } from 'vitest';
import type { LibraryFileView } from '@/api/libraryFilesApi';
import type { TranslateFn } from '@/hooks/useTranslation';
import { libraryTimeline } from './libraryFile';

const t = ((_key: string, fallback?: string, vars?: Record<string, unknown>) =>
    (fallback ?? _key).replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''))) as TranslateFn;

const version = (over: Partial<LibraryFileView['versions'][number]>) => ({
    version: 1, format: 'docx', size: 10, by: 'upload', storageKey: 'k', url: '/u', createdBy: 'me', createdAt: '2026-12-01T10:00:00Z', ...over,
}) as LibraryFileView['versions'][number];

describe('the versions of a library file, in words', () => {
    it('a file started empty from New says so on its first version, and is not called the original', () => {
        const view: LibraryFileView = { document: { id: 'd1', name: 'Naamloos document.docx' }, canEdit: true, versions: [version({ version: 1, by: 'blank' }), version({ version: 2, by: 'edit' })] };
        const lines = libraryTimeline({ id: 'd1', name: 'Naamloos document.docx', view, me: 'me' }, t, 'en-GB');
        expect(lines.map((l) => l.what)).toEqual(['Made by Bee', 'Started empty']);
        expect(lines[1].original).toBe(false);
    });

    it('an uploaded first version is the original, added by the person', () => {
        const view: LibraryFileView = { document: { id: 'd1', name: 'Offerte.docx' }, canEdit: true, versions: [version({ version: 1, by: 'upload' })] };
        const [line] = libraryTimeline({ id: 'd1', name: 'Offerte.docx', view, me: 'me' }, t, 'en-GB');
        expect(line.what).toBe('Added by you');
        expect(line.original).toBe(true);
    });
});
