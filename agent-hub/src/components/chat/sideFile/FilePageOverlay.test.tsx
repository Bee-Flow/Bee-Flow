import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import FilePageOverlay from './FilePageOverlay';
import type { HitPage } from './fileSelection';

/** One click selects one object; the pointer on "Ask about this" outlines nothing under it (no second object seems picked). */
const PAGE: HitPage = {
    page: 1, slide: 1, hidden: false, aspect: 1.7778,
    objects: [
        { ref: 's1/bg', kind: 'background', role: 'background', label: 'bg', box: [0, 0, 1, 1], z: 0 },
        { ref: 's1/2', kind: 'text', role: 'title', label: 'Title', box: [0.05, 0.05, 0.4, 0.1], z: 1 },
        { ref: 's1/3', kind: 'picture', role: 'picture', label: 'Picture', box: [0, 0, 1, 1], z: 2 },
    ],
};

function renderOverlay() {
    return render(
        <div className="relative">
            <FilePageOverlay page={PAGE} pagePx={{ w: 600, h: 340 }} selectable selected={[{ ref: 's1/2', slide: 1, role: 'title' }]}
                flash={[]} onSelect={vi.fn()} askHere onAsk={vi.fn()} />
        </div>,
    );
}

describe('FilePageOverlay', () => {
    it('the pointer on the page outlines the object under it', async () => {
        const { container } = renderOverlay();
        await userEvent.setup().hover(container.querySelector('[data-file-overlay="1"]') as HTMLElement);
        expect(container.querySelector('[data-outline="hover"]')).not.toBeNull();
    });

    it('the pointer on "Ask about this" outlines nothing under the button', async () => {
        const { container } = renderOverlay();
        await userEvent.setup().hover(screen.getByTestId('ask-for-change'));
        expect(container.querySelector('[data-outline="hover"]')).toBeNull();
        expect(container.querySelectorAll('[data-outline="selected"]')).toHaveLength(1);
    });
});
