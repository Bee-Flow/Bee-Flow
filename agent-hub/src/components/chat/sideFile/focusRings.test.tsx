import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import FileVersionBar from './FileVersionBar';
import FilePageOverlay from './FilePageOverlay';
import { PAGE_FOCUS_RING } from './overlayParts';
import type { HitPage } from './fileSelection';
import type { GridWindow } from '@/api/queries/filePreviews';
import { GridHarness } from './grid/SheetGrid.testkit';

/**
 * A focused slide or page shows its ring on all four sides: drawn inside the page (an outer ring is cut off by the
 * scrolling box when the page sits at its top), and focusing scrolls the page in with room above it. The version
 * arrows keep room around "Version 3", so an arrow's ring never covers it.
 */
const PAGE: HitPage = {
    page: 1, slide: 1, hidden: false, aspect: 1.7778,
    objects: [{ ref: 's1/bg', kind: 'background', role: 'background', label: 'bg', box: [0, 0, 1, 1], z: 0 }],
};

describe('focus rings in the file panel', () => {
    it('a slide’s ring is drawn inside it, with room to scroll it in', () => {
        render(<FilePageOverlay page={PAGE} pagePx={{ w: 600, h: 340 }} selectable selected={[]} flash={[]} onSelect={vi.fn()} askHere={false} onAsk={vi.fn()} />);
        const slide = screen.getByRole('group');
        for (const part of PAGE_FOCUS_RING.split(' ')) expect(slide.className).toContain(part);
        expect(PAGE_FOCUS_RING).toContain('inset');
        expect(PAGE_FOCUS_RING).toMatch(/scroll-m/);
        expect(slide.className).not.toContain('ring-offset');
    });

    it('the file\'s name is plain text: the focus lands on it when the panel opens, without a ring around it', () => {
        render(<FileVersionBar name="Offerte.pdf" versions={[1]} shown={1} onStep={vi.fn()} downloadUrl={null} onClose={vi.fn()} />);
        const heading = screen.getByRole('heading', { name: 'Offerte.pdf' });
        expect(heading.tagName).toBe('H2');
        expect(heading.className).toContain('outline-none');
        expect(heading.className).not.toMatch(/focus-visible:outline-solid|focus:ring|focus-visible:ring/);
    });

    it('the version arrows keep room around the version label', () => {
        render(<FileVersionBar name="Deck.pptx" versions={[1, 2, 3]} shown={3} onStep={vi.fn()} downloadUrl={null} onClose={vi.fn()} />);
        const row = screen.getByTestId('file-panel-version').parentElement as HTMLElement;
        expect(row.className).toMatch(/\bgap-1\.5\b/);
    });

    it('the bar\'s controls draw their ring just inside, so the panel\'s top edge never cuts it off', () => {
        render(<FileVersionBar name="Deck.pptx" versions={[1, 2, 3]} shown={2} onStep={vi.fn()} downloadUrl="/d" onClose={vi.fn()} />);
        for (const name of ['Previous version', 'Next version', 'Close']) {
            const control = screen.getByRole('button', { name });
            expect(control.className).toContain('focus-visible:-outline-offset-2');
            expect(control.className.split(' ')).not.toContain('focus-visible:outline-offset-2');
        }
    });

    it('an arrow at the end of the versions is out of the Tab order, the other one in it', () => {
        render(<FileVersionBar name="Deck.pptx" versions={[1, 2, 3]} shown={3} onStep={vi.fn()} downloadUrl={null} onClose={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Next version' })).toHaveAttribute('tabindex', '-1');
        expect(screen.getByRole('button', { name: 'Previous version' })).not.toHaveAttribute('tabindex');
    });

    it('the grid’s ring is a layer over it, above its sticky headers, shown while the grid has the keyboard focus', () => {
        const window: GridWindow = {
            sheets: [{ name: 'Q3' }], sheet: 'Q3', size: { rows: 2, columns: 2 }, frozen: { rows: 1, columns: 0 },
            columns: [], defaultWidth: 80, merges: [], styles: [], from: 1, to: 100,
            rows: [{ row: 1, cells: [{ column: 1, text: 'Datum' }] }],
        };
        render(<GridHarness window={window} />);
        const ring = screen.getByTestId('grid-focus-ring');
        expect(screen.getByRole('grid').nextElementSibling).toBe(ring);
        expect(screen.getByRole('grid').className).toContain('peer');
        expect(ring.className).toContain('peer-focus-visible:block');
        expect(ring.className).toMatch(/\bz-40\b/);
    });
});
