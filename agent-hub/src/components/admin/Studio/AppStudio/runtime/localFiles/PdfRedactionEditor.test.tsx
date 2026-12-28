import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { stub } from '@/test/mocks';
import { DEFAULT_RUNTIME, RuntimeProvider } from '../RuntimeContext';
import { UiStore, UiStoreContext } from '../uiState';
import * as inspect from './inspect';
import { readLimits } from './intake';
import * as pdf from './pdf';
import PdfRedactionEditor from './PdfRedactionEditor';
import { readPlan } from './regions';
import type { Sheet } from './types';
import { workspace } from './workspace';

const region = { x: .1, y: .1, width: .3, height: .2, kind: 'manual' } as const;

afterEach(() => vi.restoreAllMocks());

async function setup(paintFails = false, regions: Sheet['regions'] = [region]) {
    const sheet = (): Sheet => ({ width: 400, height: 600, scan: false, words: [], ocr: 'none', approved: false, regions });
    vi.spyOn(inspect, 'createReader').mockReturnValue({ read: async () => [sheet(), sheet()], dispose: () => undefined });
    vi.spyOn(pdf, 'withPdf').mockImplementation(async (_file, _signal, renderPage) =>
        renderPage(stub<Parameters<typeof renderPage>[0]>({ getPage: async () => ({}) })));
    vi.spyOn(pdf, 'bitmap').mockImplementation(async () => document.createElement('canvas'));
    const drawImage = vi.fn();
    const fillRect = vi.fn(() => {
        if (paintFails) throw new Error('Paint failed');
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(stub<CanvasRenderingContext2D>({ drawImage, fillRect }));
    const ui = new UiStore();
    const queue = workspace(ui, undefined);
    const file = new File(['%PDF-'], 'sample.pdf', { type: 'application/pdf' });
    queue.add([file], readLimits({}), readPlan({ process: 'review' }));
    await queue.run();
    const { container } = render(<UiStoreContext.Provider value={ui}>
        <RuntimeProvider value={DEFAULT_RUNTIME}>
            <PdfRedactionEditor node={{ id: 'editor', type: 'pdf_redaction_editor', props: { view: 'swipe' } }} />
        </RuntimeProvider>
    </UiStoreContext.Provider>);
    return { queue, user: userEvent.setup(), container, fillRect };
}

it('opens clean, edits the mask in Compare and starts the next page clean', async () => {
    const { user, queue, container, fillRect } = await setup();
    const slider = await screen.findByRole('slider');
    expect(slider).toHaveAttribute('aria-valuenow', '0');
    expect(container.querySelector('canvas.block')?.parentElement).toHaveClass('invisible');
    slider.focus();
    await user.keyboard('{ArrowRight}');
    expect(slider).toHaveAttribute('aria-valuenow', '2');
    const toggle = screen.getByRole('button', { name: 'Draw mask' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(container.querySelector('[data-drawing]')).toBeNull();
    await user.click(toggle);
    const layer = container.querySelector<HTMLDivElement>('[data-drawing="true"]')!;
    layer.setPointerCapture = vi.fn();
    layer.getBoundingClientRect = () => new DOMRect(0, 0, 400, 600);
    const gesture = { bubbles: true, isPrimary: true, pointerId: 1, button: 0 };
    act(() => {
        layer.dispatchEvent(new PointerEvent('pointerdown', { ...gesture, clientX: 220, clientY: 300 }));
        layer.dispatchEvent(new PointerEvent('pointerup', { ...gesture, clientX: 320, clientY: 420 }));
    });
    expect(queue.snapshot().selected!.pages[0].regions[1]).toMatchObject({ kind: 'manual', x: .55, y: .5 });
    expect(fillRect).toHaveBeenLastCalledWith(165, 75, 75, 30);
    expect(screen.getByRole('button', { name: 'Compare' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('slider')).toBe(slider);
    await user.click(screen.getByRole('button', { name: 'Remove last region' }));
    expect(queue.snapshot().selected!.pages[0].regions).toEqual([region]);
    await user.click(screen.getByRole('button', { name: 'Approve page' }));
    expect(await screen.findByRole('slider')).toHaveAttribute('aria-valuenow', '0');
});

it('keeps approval disabled when the copy could not be painted', async () => {
    const { container } = await setup(true);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not render this page/i);
    expect(screen.getByRole('button', { name: 'Approve page' })).toBeDisabled();
    expect(container.querySelector('canvas.block')?.parentElement).toHaveClass('invisible');
});

it('resamples both layers at the display resolution without moving masks or losing zoom detail', async () => {
    let width = 60;
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, width / 2));
    const { user, container, fillRect } = await setup();
    const slider = await screen.findByRole('slider');
    const source = container.querySelector<HTMLCanvasElement>('canvas.block')!;
    const sizes = () => Array.from(container.querySelectorAll<HTMLCanvasElement>('canvas[aria-hidden]'), c => [c.width, c.height]);
    expect(sizes()).toEqual([[60, 30]]);
    expect(fillRect).toHaveBeenLastCalledWith(30, 15, 90, 31);
    slider.focus();
    await user.keyboard('{ArrowRight}');
    expect(sizes()).toEqual([[60, 30], [60, 30]]);
    width = 240;
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(sizes()).toEqual([[240, 120], [240, 120]]);
    width = 600;
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(sizes()).toEqual([[300, 150]]);
    expect(source.width).toBe(300);
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '2');
});

it('keeps a smaller contact clickable above an overlapping panel without renumbering the queue', async () => {
    const contact = { x: .09, y: .16, width: .12, height: .04, kind: 'contact' } as const;
    const panel = { x: .1, y: .1, width: .45, height: .25, kind: 'drawing' } as const;
    const { user, queue } = await setup(false, [contact, panel, region]);
    await screen.findByRole('slider');
    await user.click(screen.getByRole('button', { name: 'Regions' }));
    const layers = screen.getAllByRole('button', { name: /^Remove region / });
    expect(layers.map(el => el.getAttribute('aria-label'))).toEqual(['Remove region 2', 'Remove region 1', 'Remove region 3']);
    expect(queue.snapshot().selected!.pages[0].regions).toEqual([contact, panel, region]);
    await user.click(layers[1]);
    expect(queue.snapshot().selected!.pages[0].regions).toEqual([panel, region]);
});
