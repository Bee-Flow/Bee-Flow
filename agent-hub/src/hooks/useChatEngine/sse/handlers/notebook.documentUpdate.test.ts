import { describe, it, expect, vi } from 'vitest';
import { dispatchSSEEvent } from '../dispatch';
import type { SseEventData } from '../../types';
import { quietContext, turnIds } from '@/test/sseHarness';

const ids = turnIds();
const ctx = quietContext();

describe('document_update', () => {
    it('becomes the beeflow:document-updated DOM event, with the changed sheet cells along', () => {
        const seen = vi.fn();
        window.addEventListener('beeflow:document-updated', seen);
        const sheet = { tab: 't1', changes: { A2: { before: 'Sem', after: 'Gerard' } } };
        dispatchSSEEvent(ctx, 'document_update', { documentId: 'd1', name: 'Leden', sheet } as unknown as SseEventData, ids);
        dispatchSSEEvent(ctx, 'document_update', { documentId: 'd2', name: 'Plan' } as unknown as SseEventData, ids);
        window.removeEventListener('beeflow:document-updated', seen);
        const details = seen.mock.calls.map((c) => (c[0] as CustomEvent).detail);
        expect(details[0]).toMatchObject({ documentId: 'd1', name: 'Leden', sheet });
        expect(details[1].documentId).toBe('d2');
        expect(details[1].sheet).toBeUndefined();
    });
});
