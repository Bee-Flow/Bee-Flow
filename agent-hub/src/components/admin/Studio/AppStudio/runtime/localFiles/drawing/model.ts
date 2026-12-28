import { rectangle as box } from '../regions';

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
