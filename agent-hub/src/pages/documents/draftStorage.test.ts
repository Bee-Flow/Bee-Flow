import { beforeEach, describe, expect, it } from 'vitest';
import { readDraft } from './useDocumentAutosave';
import { clearUser, scopedKey, setCurrentUser } from '../../utils/scopedStorage';

/**
 * A document draft kept for the tab belongs to the account that typed it: the
 * next account signed in on the same tab neither sees nor restores it, sign-out
 * sweeps it, and a draft from before this scoping (a bare key that says
 * nobody's name) is dropped instead of being handed to whoever reads it first.
 */

const draft = (html: string) => JSON.stringify({ html, base: 'v1', at: 1 });

beforeEach(() => {
    sessionStorage.clear();
    setCurrentUser(null);
});

describe('document drafts per account', () => {
    it('a draft is kept under the signed-in account and read back by it', () => {
        setCurrentUser('u1');
        sessionStorage.setItem(scopedKey('u1', 'document-draft:d1'), draft('<p>mine</p>'));
        expect(readDraft('d1')?.html).toBe('<p>mine</p>');
    });

    it('the next account on the same tab does not get it', () => {
        sessionStorage.setItem(scopedKey('u1', 'document-draft:d1'), draft('<p>of u1</p>'));
        setCurrentUser('u2');
        expect(readDraft('d1')).toBeNull();
    });

    it('sign-out sweeps it', () => {
        sessionStorage.setItem(scopedKey('u1', 'document-draft:d1'), draft('<p>of u1</p>'));
        clearUser('u1');
        setCurrentUser('u1');
        expect(readDraft('d1')).toBeNull();
    });

    it('a draft under the old bare key is dropped, not adopted by the account that reads it', () => {
        sessionStorage.setItem('document-draft:d1', draft('<p>nobody knows whose</p>'));
        sessionStorage.setItem('document-settings-draft:d1', JSON.stringify({ settings: {}, kind: 'document', visibility: 'private' }));
        setCurrentUser('u2');
        expect(readDraft('d1')).toBeNull();
        expect(sessionStorage.getItem('document-draft:d1')).toBeNull();
        expect(sessionStorage.getItem('document-settings-draft:d1')).toBeNull();
    });

    it('nobody signed in: no draft is read', () => {
        sessionStorage.setItem(scopedKey('u1', 'document-draft:d1'), draft('<p>of u1</p>'));
        expect(readDraft('d1')).toBeNull();
    });
});
