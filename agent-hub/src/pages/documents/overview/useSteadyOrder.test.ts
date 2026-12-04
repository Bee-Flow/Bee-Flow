import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useSteadyOrder } from './useSteadyOrder';

const rows = (...ids: string[]) => ids.map((id) => ({ id, name: `${id}-now` }));
const order = (list: readonly { id: string }[]) => list.map((r) => r.id);

describe('a list that does not move under the pointer', () => {
    it('keeps the rows where they were while held, a new one on top, a gone one gone, every row its newest facts', () => {
        const { result, rerender } = renderHook(({ items, held }) => useSteadyOrder(items, held), { initialProps: { items: rows('a', 'b', 'c'), held: false } });
        rerender({ items: rows('a', 'b', 'c'), held: true });
        rerender({ items: rows('c', 'new', 'a'), held: true });
        expect(order(result.current)).toEqual(['new', 'a', 'c']);
        expect(result.current[1]).toEqual({ id: 'a', name: 'a-now' });
    });

    it('takes the list\'s own order again once the pointer leaves', () => {
        const { result, rerender } = renderHook(({ items, held }) => useSteadyOrder(items, held), { initialProps: { items: rows('a', 'b'), held: true } });
        rerender({ items: rows('b', 'a'), held: true });
        expect(order(result.current)).toEqual(['a', 'b']);
        rerender({ items: rows('b', 'a'), held: false });
        expect(order(result.current)).toEqual(['b', 'a']);
    });

    it('never holds back an order the person asked for', () => {
        const { result, rerender } = renderHook(({ items, asked }) => useSteadyOrder(items, true, asked), { initialProps: { items: rows('a', 'b'), asked: 'updated' } });
        rerender({ items: rows('b', 'a'), asked: 'name' });
        expect(order(result.current)).toEqual(['b', 'a']);
    });
});
