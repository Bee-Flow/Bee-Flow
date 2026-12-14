import { describe, expect, it } from 'vitest';
import { CARD, READABLE_SCALE, mapFromAppTables, mapFromGraph, nextStepOf, placeCards, visibleMap } from './tablesMapModel';
import type { TableCard, TablesMap } from './tablesMapModel';

/** The Tables tab without React: the app's own tables as cards and links, the next step, and where cards sit. */

const TABLES = [
    { id: 't_cust', key: 'customers', name: 'Customers', rowCount: 4, fields: [{ key: 'name', type: 'text' }, { key: 'invoices', type: 'relation', relation: { table: 't_inv' } }] },
    { id: 't_inv', key: 'invoices', name: 'Invoices', rowCount: 9, fields: [{ key: 'customer', type: 'relation', relation: { table: 'customers' } }] },
    { id: 't_note', key: 'notes', name: 'Notes', fields: [] },
];

describe('tablesMapModel status', () => {
    const model = (over: Record<string, unknown>) => ({ id: 'm1', key: 'm', name: 'M', layer: 'model', fields: [], steps: [], rows: 5, refreshedAt: 'x', ...over });
    const card = (table: Record<string, unknown>) => mapFromGraph({ nodes: [{ id: 'm1', key: 'm', name: 'M', kind: 'model' }], edges: [], screens: [] }, { tables: [model(table)] } as never).cards.find((c) => c.id === 'm1');

    it('does not count a run a check held as waiting or failed once its rows no longer wait', () => {
        const run = { status: 'failed', errorCode: 'check_held' };
        expect(card({ lastRun: { status: 'done', errorCode: 'check_warned' } })?.status).toBe('warning');
        expect(card({ held: true, lastRun: run })?.status).toBe('waiting');
        expect(card({ held: false, lastRun: run })?.status).toBe('fresh');
        expect(card({ held: false, lastRun: { status: 'failed', errorCode: 'refresh_failed' } })?.status).toBe('failed');
    });
});

describe('tablesMapModel', () => {
    it('makes a card per app table and one line per linked pair, by id or key', () => {
        const map = mapFromAppTables(TABLES);
        expect(map.cards.map((c) => `${c.name}:${c.kind}:${c.rows}`)).toEqual(['Customers:app:4', 'Invoices:app:9', 'Notes:app:null']);
        expect(map.lines).toEqual([{ from: 't_cust', to: 't_inv', kind: 'links', field: 'invoices' }]);
    });

    it('asks for a link while two tables have none, and nothing once they do', () => {
        const unlinked = mapFromAppTables(TABLES.map((t) => ({ ...t, fields: [] })));
        expect(nextStepOf(unlinked)).toMatchObject({ kind: 'link', card: { id: 't_cust' } });
        expect(nextStepOf(mapFromAppTables(TABLES))).toBeNull();
    });

    it('offers "Make this a model" for a wide model table that links to nothing and does not say what a row is', () => {
        const card = (id: string, over: Partial<TableCard> = {}): TableCard => ({ id, name: id, kind: 'model', status: 'fresh', rows: 120, rowPer: null, sourceId: null, columns: 9, ...over });
        const flat: TablesMap = { cards: [card('sales'), card('notes', { columns: 3 })], lines: [] };
        expect(nextStepOf(flat)).toMatchObject({ kind: 'make_model', card: { id: 'sales' } });
        expect(nextStepOf({ ...flat, cards: [card('sales', { rowPer: 'order line' }), card('notes', { columns: 3 })] })).toMatchObject({ kind: 'link' });
        expect(nextStepOf({ ...flat, lines: [{ from: 'sales', to: 'notes', kind: 'links', field: 'note' }] })).toBeNull();
        expect(nextStepOf({ cards: [card('sales', { columns: 5 })], lines: [] })).toBeNull();
        // Rows waiting for a decision still come first.
        expect(nextStepOf({ ...flat, cards: [...flat.cards, card('held', { status: 'waiting', columns: 2 })] })).toMatchObject({ kind: 'waiting' });
    });

    it('keeps parallel loads aligned when model tables also have a relationship', () => {
        const card = (id: string, kind: TableCard['kind']): TableCard => ({
            id, name: id, kind, status: null, rows: null, rowPer: null, sourceId: null,
        });
        const { at } = placeCards({
            cards: [card('a', 'source'), card('b', 'source'), card('d', 'raw'), card('c', 'raw'), card('e', 'model'), card('f', 'model')],
            lines: [
                { kind: 'loads', from: 'a', to: 'c', field: null }, { kind: 'loads', from: 'b', to: 'd', field: null },
                { kind: 'reads', from: 'c', to: 'e', field: null }, { kind: 'reads', from: 'd', to: 'f', field: null },
                { kind: 'links', from: 'f', to: 'e', field: 'company' },
            ],
        });
        expect(at.a.x).toBeLessThan(at.c.x);
        expect(at.c.x).toBeLessThan(at.e.x);
        expect(at.e.y).toBe(at.c.y);
        expect(at.e.y).toBe(at.a.y);
        expect(at.f.x).toBe(at.e.x);
        expect(at.f.y).toBe(at.b.y);
    });

    it('places a shared child next to a single-parent child without crossing the links', () => {
        const input = mapFromAppTables(['customers', 'agents', 'sales', 'addresses'].map((id) => ({ id, key: id })));
        input.lines.push(
            { kind: 'links', from: 'sales', to: 'customers', field: 'customer' },
            { kind: 'links', from: 'sales', to: 'agents', field: 'agent' },
            { kind: 'links', from: 'addresses', to: 'customers', field: 'customer' },
        );
        for (const width of [550, 1200]) {
            const { at } = placeCards(input, width);
            expect(at.customers.x).toBeLessThan(at.agents.x);
            expect(at.addresses.x).toBe(at.customers.x);
            expect(at.sales.x).toBe(at.agents.x);
        }
    });

    it('wraps within the space left by the inspector and keeps unrelated tables out of the parent links', () => {
        const input = mapFromAppTables([
            ...TABLES.slice(1), { ...TABLES[0], fields: [] },
            { id: 'products', key: 'p' }, { id: 'staff', key: 's' },
        ]);
        input.lines.push({ kind: 'links', from: 't_inv', to: 'products', field: 'product' });
        for (const available of [310, 540, 740, 1280]) {
            const { at, width } = placeCards(input, available);
            expect(at.t_note.y).toBeGreaterThan(at.t_inv.y);
            expect(at.t_inv.y).toBeGreaterThan(Math.max(at.t_cust.y, at.products.y));
            expect(width * READABLE_SCALE).toBeLessThanOrEqual(available);
            const cards = Object.values(at);
            cards.forEach((card, i) => {
                for (const other of cards.slice(i + 1)) {
                    expect(Math.abs(card.x - other.x) >= CARD.width || Math.abs(card.y - other.y) >= CARD.height).toBe(true);
                }
            });
        }
    });

    it('puts a table below the one it links to and wraps a long row', () => {
        const many = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, key: `t${i}`, name: `T${i}`, fields: [] }));
        const { at } = placeCards(visibleMap(mapFromAppTables(many), false));
        expect(new Set(Object.values(at).map((p) => p.y)).size).toBe(2);
        const linked = placeCards(mapFromAppTables(TABLES.slice(1).concat([{ ...TABLES[0], fields: [] }])));
        expect(linked.at.t_inv.y).toBeGreaterThan(linked.at.t_cust.y);
    });
});
