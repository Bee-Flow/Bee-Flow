import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LibraryPage } from './PageTemplates';

describe('a library page', () => {
    it('draws a hairline under the header once the list scrolls under it, and none at the top', () => {
        render(<LibraryPage header={<h1>Documents</h1>}><p>rows</p></LibraryPage>);
        const scroller = screen.getByTestId('library-page-scroll');
        expect(scroller).not.toHaveAttribute('data-scrolled');
        scroller.scrollTop = 120;
        fireEvent.scroll(scroller);
        expect(scroller).toHaveAttribute('data-scrolled', 'true');
        expect(scroller.className).toContain('border-[var(--ui-border)]');
        scroller.scrollTop = 0;
        fireEvent.scroll(scroller);
        expect(scroller).not.toHaveAttribute('data-scrolled');
    });
});
