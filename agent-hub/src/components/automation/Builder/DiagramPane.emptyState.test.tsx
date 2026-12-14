import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import DiagramPane from './DiagramPane';
import { TRIGGERS } from './flow/stepPalette';
import type { ComponentProps } from 'react';
import { stub } from '@/test/mocks';

/**
 * The first screen of a new automation (design 1e). Its only affordance used to
 * be the sentence "pick one from the bar above" — there was no button, and
 * the prop meant to back one was declared and never called (BFSF-327). Now
 * every trigger is a card of its own, and the assistant is one click away.
 */
describe('DiagramPane — the empty canvas', () => {
    beforeEach(cleanup);

    const title = () => screen.queryByText('What does this automation start with?');

    it('offers every trigger as a card, and adds the picked one', async () => {
        const user = userEvent.setup();
        const onAddTrigger = vi.fn();
        render(<DiagramPane definition={stub<ComponentProps<typeof DiagramPane>['definition']>(null)} editable onAddTrigger={onAddTrigger} />);
        expect(title()).toBeTruthy();
        const grid = screen.getByTestId('empty-trigger-grid');
        expect(grid.querySelectorAll('button').length).toBe(TRIGGERS.length);
        await user.click(screen.getByRole('button', { name: /^Form/ }));
        expect(onAddTrigger).toHaveBeenCalledWith(expect.objectContaining({ kind: 'trigger', triggerKind: 'form' }));
    });

    it('falls back to the picker when only the palette handler is wired', async () => {
        const user = userEvent.setup();
        const onRequestOpenPalette = vi.fn();
        render(<DiagramPane definition={stub<ComponentProps<typeof DiagramPane>['definition']>(null)} editable onRequestOpenPalette={onRequestOpenPalette} />);
        await user.click(screen.getByRole('button', { name: /^Schedule/ }));
        expect(onRequestOpenPalette).toHaveBeenCalledTimes(1);
    });

    it('hands the whole automation to the assistant when the host wires it', async () => {
        const user = userEvent.setup();
        const onOpenAssistant = vi.fn();
        render(<DiagramPane definition={stub<ComponentProps<typeof DiagramPane>['definition']>(null)} editable onAddTrigger={vi.fn()} onOpenAssistant={onOpenAssistant} />);
        // With the assistant wired, it asks first and the trigger cards come second.
        expect(screen.getByText('What should happen? Tell me in your own words.')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Describe it to the assistant' }));
        expect(onOpenAssistant).toHaveBeenCalledTimes(1);
    });

    it('passes an example brief through to the host', async () => {
        const user = userEvent.setup();
        const onSendBrief = vi.fn();
        render(<DiagramPane definition={stub<ComponentProps<typeof DiagramPane>['definition']>(null)} editable onAddTrigger={vi.fn()} onSendBrief={onSendBrief} />);
        await user.click(screen.getAllByTestId('empty-brief')[1]);
        expect(onSendBrief).toHaveBeenCalledWith(expect.stringMatching(/Every Monday/));
    });

    it('explains how to start without sending the user to a ribbon that is absent', () => {
        render(<DiagramPane definition={stub<ComponentProps<typeof DiagramPane>['definition']>(null)} editable onAddTrigger={vi.fn()} />);
        expect(screen.getByText(/Choose what starts a run/)).toBeTruthy();
        expect(screen.queryByText(/bar above/i)).toBeNull();
    });

    it('renders no button on a surface that has no handler to call', () => {
        // Static thumbnails and read-only replays pass no handler; a button
        // that did nothing would be worse than none.
        render(<DiagramPane definition={stub<ComponentProps<typeof DiagramPane>['definition']>(null)} />);
        expect(title()).toBeTruthy();
        expect(screen.queryAllByRole('button').length).toBe(0);
    });

    it('gives way to the canvas as soon as there is a trigger', () => {
        render(<DiagramPane
            definition={{ trigger: { id: 'trg', type: 'trigger', kind: 'manual', position: { x: 0, y: 0 } }, steps: [], edges: [] }}
            editable
            onAddTrigger={vi.fn()}
        />);
        expect(title()).toBeNull();
    });
});
