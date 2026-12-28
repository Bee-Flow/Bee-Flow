import { afterEach, expect, it, vi } from 'vitest';
import { stub } from '@/test/mocks';
import { paintPreview } from './previewScale';

afterEach(() => vi.restoreAllMocks());

it('filters from a masked original instead of letting the browser skip hairlines at fit scale', () => {
    const source = document.createElement('canvas');
    const target = document.createElement('canvas');
    target.width = 75;
    target.height = 38;
    const drawImage = vi.fn();
    const fillRect = vi.fn();
    const ctx = stub<CanvasRenderingContext2D>({ drawImage, fillRect });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    paintPreview(source, target, [{ kind: 'manual', x: .25, y: .2, width: .5, height: .2 }]);
    expect(drawImage).toHaveBeenNthCalledWith(1, source, 0, 0);
    expect(fillRect).toHaveBeenCalledWith(75, 30, 150, 30);
    expect(fillRect.mock.invocationCallOrder[0]).toBeLessThan(drawImage.mock.invocationCallOrder[1]);
    expect(ctx.imageSmoothingEnabled).toBe(true);
    expect(ctx.imageSmoothingQuality).toBe('high');
    const [masked, ...bounds] = drawImage.mock.calls[1];
    expect(masked).not.toBe(source);
    expect(bounds).toEqual([0, 0, 75, 38]);
    expect(masked.width).toBe(1);
});

it('includes the export safety pixel at the edges of a drawing mask before scaling', () => {
    const source = document.createElement('canvas');
    const copy = document.createElement('canvas');
    const fillRect = vi.fn();
    const ctx = stub<CanvasRenderingContext2D>({ drawImage: vi.fn(), fillRect });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    const manual = { kind: 'manual' as const, x: .25, y: .2, width: .5, height: .2 };
    paintPreview(source, copy, [manual], true);
    expect(fillRect).toHaveBeenLastCalledWith(74, 29, 152, 32);
    paintPreview(source, copy, [manual], false);
    expect(fillRect).toHaveBeenLastCalledWith(75, 30, 150, 30);
});
