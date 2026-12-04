import { describe, expect, it } from 'vitest';
import { gridPreviewOf } from './SideFilePanel';

/** A spreadsheet's grid is "ready" without a picture: it must read the same on every render, or the panel's held
 * picture is replaced on each render and the page stops (React: too many re-renders). */
describe('the grid of a spreadsheet beside the chat', () => {
    it('reads as the same ready view on every render', () => {
        const query = { isError: false, data: { kind: 'ready' } } as unknown as Parameters<typeof gridPreviewOf>[0];
        const first = gridPreviewOf(query);
        expect(first.status).toBe('ready');
        expect(gridPreviewOf(query)).toBe(first);
    });
});
