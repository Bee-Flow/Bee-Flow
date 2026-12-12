import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Toaster, toast } from './Toast';
import { liftOver } from './toastPlace';

/** Toasts stand in the bottom-right corner, but never over the chat's message box: above it when it reaches there. */
const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, width: right - left, height: bottom - top });

describe('liftOver', () => {
    const view = { width: 1440, height: 900 };
    it('lifts the toasts above a message box that reaches the right-hand corner', () => {
        expect(liftOver([rect(390, 740, 1440, 900)], view)).toBe(160);
    });
    it('does not lift for a box away from the corner, or a hidden one', () => {
        expect(liftOver([rect(260, 740, 740, 900)], view)).toBe(0);
        expect(liftOver([rect(0, 0, 0, 0)], view)).toBe(0);
    });
    it('lifts above a dialog footer that ends above the window edge, when the toasts would reach it', () => {
        // A centred dialog's "Save changes" row: 40px above the bottom, so a 70px stack lay over it.
        const footer = rect(400, 800, 1400, 860);
        expect(liftOver([footer], view)).toBe(0);
        expect(liftOver([footer], view, 70)).toBe(100);
    });
    it('keeps rising when clearing one box puts the stack on the next one up', () => {
        const composer = rect(800, 840, 1440, 900);
        const saveRow = rect(1000, 760, 1440, 830);
        expect(liftOver([composer, saveRow], view, 50)).toBe(140);
    });
});

describe('Toaster above the message box', () => {
    afterEach(() => { cleanup(); document.body.innerHTML = ''; });
    it('sets its lift from the chat composer on the page', () => {
        const box = document.createElement('div');
        box.setAttribute('data-chat-composer', '');
        box.getBoundingClientRect = () => ({ ...rect(0, window.innerHeight - 120, window.innerWidth, window.innerHeight), x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
        document.body.appendChild(box);
        render(<Toaster />);
        act(() => { toast.success('Saved'); });
        const stack = screen.getByRole('status').parentElement as HTMLElement;
        expect(stack.style.getPropertyValue('--toast-lift')).toBe('120px');
    });
    it('rises above the buttons in the footer of an open side panel', () => {
        const panel = document.createElement('div');
        panel.setAttribute('role', 'dialog');
        const footer = document.createElement('footer');
        footer.getBoundingClientRect = () => ({ ...rect(window.innerWidth - 480, window.innerHeight - 64, window.innerWidth, window.innerHeight), x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
        panel.appendChild(footer);
        document.body.appendChild(panel);
        render(<Toaster />);
        act(() => { toast.success('Saved'); });
        const stack = screen.getByRole('status').parentElement as HTMLElement;
        expect(stack.style.getPropertyValue('--toast-lift')).toBe('64px');
    });
    it('rises when a side panel opens while a toast is already showing, and settles when it closes', async () => {
        render(<Toaster />);
        act(() => { toast.success('Saved'); });
        const stack = screen.getByRole('status').parentElement as HTMLElement;
        expect(stack.style.getPropertyValue('--toast-lift')).toBe('0px');
        const panel = document.createElement('div');
        panel.setAttribute('role', 'dialog');
        const footer = document.createElement('footer');
        footer.getBoundingClientRect = () => ({ ...rect(window.innerWidth - 480, window.innerHeight - 64, window.innerWidth, window.innerHeight), x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
        panel.appendChild(footer);
        document.body.appendChild(panel);
        await waitFor(() => expect(stack.style.getPropertyValue('--toast-lift')).toBe('64px'));
        panel.remove();
        await waitFor(() => expect(stack.style.getPropertyValue('--toast-lift')).toBe('0px'));
    });
});
