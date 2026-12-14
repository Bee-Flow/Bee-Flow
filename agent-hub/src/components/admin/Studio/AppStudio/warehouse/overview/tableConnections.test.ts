import { describe, expect, it } from 'vitest';
import { cardRoute, routePath } from './tableConnections';
import { CARD, mapFromAppTables, placeCards, type CardLine } from './tablesMapModel';

const link = (from: string, to: string): CardLine => ({ kind: 'links', from, to, field: 'customer' });
const read = (from: string, to: string): CardLine => ({ kind: 'reads', from, to, field: null });
const tables = (...ids: string[]) => mapFromAppTables(ids.map((id) => ({ id, key: id }))).cards;

describe('table connections', () => {
    it('draws a relationship around the third table between two linked outputs', () => {
        const relationship = link('orders', 'customers');
        const layout = placeCards({
            cards: tables('a', 'b', 'customers', 'orders', 'sales'),
            lines: [read('a', 'customers'), read('b', 'orders'), read('a', 'sales'), read('b', 'sales'), relationship],
        });
        const { orders, sales, customers } = layout.at;
        expect(sales.y).toBeGreaterThan(customers.y);
        expect(sales.y).toBeLessThan(orders.y);
        const route = cardRoute(layout, relationship)!;
        expect(route.from.x).toBe(orders.x + CARD.width);
        expect(route.to.x).toBe(customers.x + CARD.width);
        expect(route.bends).toHaveLength(2);
        for (const point of route.bends) {
            expect(point.x).toBeGreaterThan(sales.x + CARD.width);
            expect(point.x + 9).toBeLessThan(layout.width);
        }
        expect(route.many.y).toBeGreaterThan(route.one.y);
        expect(routePath(route)).toContain(`L${route.one.x} ${route.one.y}`);
    });

    it('keeps wrapped links out of the rows they pass on a narrow plot', () => {
        const far = link('sales', 'customers');
        const layout = placeCards({
            cards: tables('customers', 'orders', 'sales'),
            lines: [link('orders', 'customers'), far],
        }, 330);
        const route = cardRoute(layout, far)!;
        const { orders } = layout.at;
        expect(route.bends[0].y).toBeGreaterThan(orders.y + CARD.height);
        expect(route.bends[1].x).toBeGreaterThan(orders.x + CARD.width);
        expect(route.bends[2].x).toBeGreaterThan(orders.x + CARD.width);
        expect(route.bends[3].y).toBeLessThan(orders.y);
    });

    it('routes a direct input around an intermediate calculation while keeping adjacent inputs short', () => {
        const direct = read('source', 'final');
        const first = read('source', 'calculation');
        const layout = placeCards({
            cards: tables('source', 'calculation', 'final'),
            lines: [first, read('calculation', 'final'), direct],
        });
        const route = cardRoute(layout, direct)!;
        expect(route.bends[1].y).toBeGreaterThan(layout.at.calculation.y + CARD.height);
        expect(route.bends[1].y).toBeLessThan(layout.height);
        expect(route.to.x).toBe(layout.at.final.x);
        expect(cardRoute(layout, first)?.bends).toHaveLength(0);
        expect(cardRoute(layout, read('missing', 'final'))).toBeNull();
    });
});
