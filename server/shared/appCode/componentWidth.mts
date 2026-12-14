/** Dimensions of the inner document, in CSS pixels. Never use the size of the scaled screenshot. */
export type ComponentWidth = { available: number; content: number };

export function widthOf(value: unknown): ComponentWidth | undefined {
    if (!value || typeof value !== 'object' || !('available' in value) || !('content' in value)) return;
    const { available, content } = value;
    if (typeof available === 'number' && typeof content === 'number' && Number.isSafeInteger(available)
        && Number.isSafeInteger(content) && available > 0 && content >= available) return { available, content };
}

/** CSS pixel rounding can leave a one-pixel difference on an otherwise fitting screen. */
export const fitsWidth = (layout: ComponentWidth) => layout.content <= layout.available + 1;
