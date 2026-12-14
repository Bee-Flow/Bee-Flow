import { CARD, type CardLine, type MapLayout, type Placed } from './tablesMapModel';

type Route = { from: Placed; many: Placed; one: Placed; to: Placed; bends: Placed[] };
const point = (x: number, y: number) => ({ x, y });
const transpose = ({ x, y }: Placed) => point(y, x);

/** Relationships share a column in source view. Keep the line outside any tables in between. */
function sameRow(a: Placed, b: Placed, width: number, height: number, boundary: number): Route {
    const sign = Math.sign(b.x - a.x);
    if (sign && Math.abs(b.x - a.x) < 2 * width) {
        const y = a.y + height / 2;
        const x = a.x + (sign > 0 ? width : 0);
        const end = b.x + (sign > 0 ? 0 : width);
        return { from: point(x, y), many: point(x + sign * 15, y), one: point(end - sign * 15, y), to: point(end, y), bends: [] };
    }
    const edge = a.y + height;
    const inset = (sign || 1) * width / 4;
    const x = a.x + width / 2 + inset;
    const end = b.x + width / 2 - inset;
    const lane = edge + Math.min(21, boundary - edge - 10);
    return {
        from: point(x, edge), to: point(end, edge), many: point(x, lane), one: point(end, lane),
        bends: [point(x, lane), point(end, lane)],
    };
}

/** For a connection that skips rows, travel between rows to the clear outer margin.
 * Otherwise use the facing sides, separating sibling ports on a one-to-many relationship. */
function betweenRows(a: Placed, b: Placed, size: typeof CARD, extent: number, kind: 'link' | 'input' | 'cross') {
    const sign = Math.sign(b.y - a.y);
    const long = Math.abs(b.y - a.y) >= 2 * size.height;
    const shift = long ? size.width / 2 - 28 : kind === 'cross' ? 42 : 0;
    const spread = !long && kind === 'link' ? Math.max(-68, Math.min(68, (b.x - a.x) * 0.3)) : 0;
    const x = a.x + size.width / 2 + shift + spread;
    const end = b.x + size.width / 2 + shift - spread;
    const y = a.y + (sign > 0 ? size.height : 0);
    const target = b.y + (sign > 0 ? 0 : size.height);
    const startLane = y + sign * 24;
    const endLane = target - sign * 24;
    return {
        from: point(x, y), to: point(end, target), many: point(x, y + sign * 15), one: point(end, target - sign * 15),
        bends: long ? [point(x, startLane), point(extent - 10, startLane), point(extent - 10, endLane), point(end, endLane)] : [],
    };
}

/** Normalise both layouts to rows. In source view the progression axis is horizontal. */
export function cardRoute({ at, width, height, flow }: MapLayout, line: CardLine): Route | null {
    if (!at[line.from] || !at[line.to]) return null;
    const a = flow ? transpose(at[line.from]) : at[line.from];
    const b = flow ? transpose(at[line.to]) : at[line.to];
    const size = flow ? { width: CARD.height, height: CARD.width } : CARD;
    const kind = line.kind !== 'links' ? 'input' : flow ? 'cross' : 'link';
    const route = a.y === b.y
        ? sameRow(a, b, size.width, size.height, flow ? width : height)
        : betweenRows(a, b, size, flow ? height : width, kind);
    if (!flow) return route;
    return {
        from: transpose(route.from), many: transpose(route.many), one: transpose(route.one), to: transpose(route.to),
        bends: route.bends.map(transpose),
    };
}

const xy = (p: Placed) => `${p.x} ${p.y}`;

export function routePath({ from, many, one, to, bends }: Route) {
    if (bends.length) return 'M' + [from, ...bends, to].map(xy).join(' L');
    const horizontal = from.y === many.y;
    const mid = (a: Placed, b: Placed) => horizontal
        ? point((a.x + b.x) / 2, a.y)
        : point(a.x, (a.y + b.y) / 2);
    return `M${xy(from)} L${xy(many)} C${xy(mid(from, to))}, ${xy(mid(to, from))}, ${xy(one)} L${xy(to)}`;
}
