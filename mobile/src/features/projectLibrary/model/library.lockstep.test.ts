/**
 * The folders of a project's Documents run beside the web's own folderView
 * (agent-hub projects/workspace/content/useDocumentFolderView.ts) on the same
 * fixtures (differential).
 */

import { loadWebFunctions } from '@/shared/testing/webModule';

import { folderNameValid, folderView, nameMatches } from './folders';

type Fn = (...args: unknown[]) => unknown;
const web = loadWebFunctions<{ folderView: Fn }>('components/projects/workspace/content/useDocumentFolderView.ts', ['folderView']);

const DOCS = [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }, { id: 'd4' }];
const FOLDERS = [{ id: 'f1', name: 'Contracts' }, { id: 'f2', name: 'Offers' }];
const PLACEMENTS = { d1: 'f1', d2: 'f1', d3: 'gone', d9: 'f2' };

describe('folderView, beside the web', () => {
    it.each([null, 'f1', 'f2', 'gone', 'nope'])('agrees with the folder %s open', (current) => {
        const mine = folderView(DOCS, PLACEMENTS, FOLDERS, current);
        expect(mine).toEqual(web.folderView(DOCS, PLACEMENTS, FOLDERS, current));
    });

    it('counts only folders that exist, and shows everything when the open one is gone', () => {
        expect(folderView(DOCS, PLACEMENTS, FOLDERS, 'f1')).toEqual({ shown: [{ id: 'd1' }, { id: 'd2' }], counts: { f1: 2 }, current: 'f1' });
        expect(folderView(DOCS, PLACEMENTS, FOLDERS, 'gone').shown).toHaveLength(4);
    });
});

describe('names', () => {
    it('matches words in a name, case ignored', () => {
        expect(nameMatches('Offer for ACME', ' acme ')).toBe(true);
        expect(nameMatches('Offer', 'contract')).toBe(false);
        expect(nameMatches('Offer', '  ')).toBe(true);
    });

    it('takes a folder name of 1 to 120 characters', () => {
        expect(folderNameValid('  ')).toBe(false);
        expect(folderNameValid(' Contracts ')).toBe(true);
        expect(folderNameValid('x'.repeat(121))).toBe(false);
    });
});
