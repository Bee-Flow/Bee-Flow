import { translate } from '@/core/i18n';

import { rowLine } from './rowWords';
import type { StudioDocumentRow } from './types';

const row = (extra: Partial<StudioDocumentRow>): StudioDocumentRow => ({
    id: 'r1',
    userId: 'me',
    name: 'x',
    docType: 'invoice',
    description: '',
    kind: 'document',
    visibility: 'private',
    categories: [],
    versionId: null,
    htmlSize: 0,
    updatedAt: null,
    projectId: null,
    file: null,
    ...extra,
});
const file = (family: string, origin: { kind: string; conversationTitle: string } | null = null) => ({ format: '', family, version: 1, size: 0, locked: false, origin });

describe('rowLine', () => {
    const t = translate;

    it('names a file by its family and a Bee Flow kind by its plain name', () => {
        expect(rowLine(t, row({ docType: 'file', file: file('word') }), 'me')).toBe('Word · Private');
        expect(rowLine(t, row({ docType: 'file', file: file('picture') }), 'me')).toBe('Picture · Private');
        expect(rowLine(t, row({ docType: 'page' }), 'me')).toBe('Bee Flow text · Private');
        expect(rowLine(t, row({ docType: 'invoice' }), 'me')).toBe('Invoice · Private');
        expect(rowLine(t, row({ docType: 'document' }), 'me')).toBe('Designed document · Private');
        expect(rowLine(t, row({ kind: 'template' }), 'me')).toBe('Template · Private');
    });

    it('says where it lives and that it came from a chat', () => {
        expect(rowLine(t, row({ projectId: 'p1' }), 'me')).toBe('Invoice · In a project');
        expect(rowLine(t, row({ userId: 'someone' }), 'me')).toBe('Invoice · Shared with me');
        expect(rowLine(t, row({ visibility: 'team' }), 'me')).toBe('Invoice · Shared with colleagues');
        expect(rowLine(t, row({ docType: 'file', file: file('pdf', { kind: 'conversation', conversationTitle: '' }) }), 'me')).toBe('PDF · Private · From chat ‘Untitled chat’');
    });
});
