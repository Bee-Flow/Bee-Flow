import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TileShown } from './FileTile';

/** A grid card's miniature: a page of a document on a sheet, a slide of a deck as the landscape slide it is. */
describe('FileTile miniature', () => {
    it('a deck shows its first slide in a landscape frame, not at the top of a portrait sheet', () => {
        const { unmount } = render(<TileShown data={{ kind: 'page', src: 'blob:slide' }} name="Deck.pptx" kind="presentation" />);
        expect(screen.getByTestId('file-tile-slide')).toBeInTheDocument();
        expect(screen.queryByTestId('file-tile-page')).toBeNull();
        unmount();
        render(<TileShown data={{ kind: 'page', src: 'blob:page' }} name="Memo.docx" kind="word" />);
        expect(screen.getByTestId('file-tile-page')).toBeInTheDocument();
    });
});
