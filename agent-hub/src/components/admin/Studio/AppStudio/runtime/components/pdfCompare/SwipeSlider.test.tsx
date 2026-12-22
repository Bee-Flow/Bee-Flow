import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import SwipeSlider from './SwipeSlider';

it('keeps the grab offset, ignores other pointers and stops on lost capture', () => {
    const change = vi.fn();
    render(<div><SwipeSlider label="Compare" value={50} onChange={change} /></div>);
    const slider = screen.getByRole('slider');
    slider.setPointerCapture = vi.fn();
    slider.getBoundingClientRect = () => new DOMRect(188, 0, 24, 300);
    slider.parentElement!.getBoundingClientRect = () => new DOMRect(100, 0, 200, 300);
    const sendPointer = (type: string, clientX: number, pointerId = 7) =>
        act(() => { slider.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, isPrimary: true, button: 0, clientX })); });
    sendPointer('pointerdown', 210);
    sendPointer('pointermove', 240, 8);
    expect(change).not.toHaveBeenCalled();
    sendPointer('pointermove', 230);
    expect(change).toHaveBeenLastCalledWith(60);
    sendPointer('pointermove', 300);
    expect(change).toHaveBeenLastCalledWith(100);
    sendPointer('lostpointercapture', 300);
    sendPointer('pointermove', 135);
    expect(change).toHaveBeenCalledTimes(2);
});
