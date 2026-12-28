import { rectangle as box } from '../regions';
import { LocalFileError } from '../types';

// Apply the same limit to native spans, OCR lines and individual words.
// A truncated run could leave an identifier outside the proposed masks.
export function drawingText(text: string) {
    if (text.length > 8192) throw new LocalFileError('large');
    return text;
}

export type TextBox = {
    text: string;
    x: number;
    y: number;
    w: number;
    h: number;
    word?: boolean;
    vertical?: boolean;
    turn?: number;
};

type Point = { x: number; y: number };
export type Mask = Point & { w: number; h: number; label: string };
export function rectangle(a: Point, b: Point, label: string): Mask | null {
    const area = box(a.x, a.y, b.x, b.y);
    return area && { x: area.x, y: area.y, w: area.width, h: area.height, label };
}
