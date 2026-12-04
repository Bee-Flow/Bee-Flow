import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import useDocumentInAddress, { documentIdInAddress, withDocumentId } from './useDocumentInAddress';

afterEach(() => { window.history.replaceState(null, '', '/'); });

describe('the document id in the address', () => {
    it('reads and writes ?doc= without touching other query parts', () => {
        expect(documentIdInAddress('?a=1&doc=d1')).toBe('d1');
        expect(documentIdInAddress('')).toBeNull();
        expect(withDocumentId('?a=1', 'd1')).toBe('?a=1&doc=d1');
        expect(withDocumentId('?a=1&doc=d1', null)).toBe('?a=1');
        expect(withDocumentId('?doc=d1', null)).toBe('');
    });

    it('puts the open document in the address, keeps it when the chat rewrites the path, and takes it off on close', () => {
        window.history.replaceState(null, '', '/app');
        const open = vi.fn();
        const { rerender } = renderHook(({ id }: { id: string | null }) => useDocumentInAddress(id, open), { initialProps: { id: null as string | null } });
        rerender({ id: 'd1' });
        expect(window.location.pathname + window.location.search).toBe('/app?doc=d1');
        // The chat got its id: the hub rewrites the path and drops the query; the next render puts it back.
        window.history.replaceState(null, '', '/app/d/abc12345');
        rerender({ id: 'd1' });
        expect(window.location.pathname + window.location.search).toBe('/app/d/abc12345?doc=d1');
        rerender({ id: null });
        expect(window.location.search).toBe('');
        expect(open).not.toHaveBeenCalled();
    });

    it('opens the document an address names on arrival, and keeps the id until it is open', () => {
        window.history.replaceState(null, '', '/app?doc=d9');
        const open = vi.fn();
        const { rerender } = renderHook(({ id }: { id: string | null }) => useDocumentInAddress(id, open), { initialProps: { id: null as string | null } });
        expect(open).toHaveBeenCalledWith('d9');
        expect(window.location.search).toBe('?doc=d9');
        rerender({ id: 'd9' });
        expect(window.location.search).toBe('?doc=d9');
    });
});
