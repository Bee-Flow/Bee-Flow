import { act, cleanup, render, screen } from '@testing-library/react';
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
});
