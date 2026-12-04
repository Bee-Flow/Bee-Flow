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

describe('FilePageOverlay on a text box with bullets', () => {
    const BODY: HitPage = {
        page: 2, slide: 2, hidden: false, aspect: 2,
        objects: [
            { ref: 's2/bg', kind: 'background', role: 'background', label: 'bg', box: [0, 0, 1, 1], z: 0 },
            { ref: 's2/3', kind: 'text', role: 'body', label: 'Text', box: [0.1, 0.2, 0.8, 0.6], z: 1 },
        ],
    };
    const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const LINES: Record<string, DOMRect> = {
        'Alan Turing stelt de vraag': rect(150, 150, 450, 20),
        'De imitatiespel-test wordt een maatstaf': rect(150, 200, 500, 20),
    };

    it('a click on the second bullet selects the box with that bullet\'s text, not the whole box', async () => {
        const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            return LINES[this.textContent ?? ''] && this.tagName === 'SPAN' ? LINES[this.textContent ?? ''] as DOMRect : rect(0, 0, 1000, 500);
        });
        const onSelect = vi.fn();
        const { container } = render(
            <div data-pdf-viewer-page={2} className="relative">
                <div data-pdf-text-layer>{Object.keys(LINES).map((text) => <span key={text}>{text}</span>)}</div>
                <FilePageOverlay page={BODY} pagePx={{ w: 1000, h: 500 }} selectable selected={[]} flash={[]} onSelect={onSelect} askHere={false} onAsk={vi.fn()} />
            </div>,
        );
        const overlay = container.querySelector('[data-file-overlay="2"]') as HTMLElement;
        await userEvent.setup().pointer({ keys: '[MouseLeft]', target: overlay, coords: { clientX: 300, clientY: 210 } });
        expect(onSelect).toHaveBeenLastCalledWith([{ ref: 's2/3', slide: 2, role: 'body', quote: 'De imitatiespel-test wordt een maatstaf' }]);
        spy.mockRestore();
    });
});
