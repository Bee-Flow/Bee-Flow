import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { dismissColumnProposal, proposalFromToolCall, publishColumnProposal, resetColumnProposals, useColumnProposals } from './columnProposals';

const RESULT = JSON.stringify({
    proposal: { tableId: 'tbl_mod001', upTo: 0, name: 'big', expr: 'amount * 10', step: { derive: { big: 'amount * 10' } }, type: 'number', rows: 30, filled: 30, empty: null, capped: false, examples: null },
    sample: [{ amount: 1, big: 10 }],
});

describe('a column the assistant proposed', () => {
    afterEach(() => resetColumnProposals());

    it('is read from the result of a successful app_propose_column call, and from nothing else', () => {
        const p = proposalFromToolCall({ name: 'app_propose_column', ok: true, result: RESULT }, 5);
        expect(p).toMatchObject({ tableId: 'tbl_mod001', upTo: 0, name: 'big', expr: 'amount * 10', step: { derive: { big: 'amount * 10' } }, rows: 30, filled: 30, capped: false, at: 5 });
        expect(proposalFromToolCall({ name: 'app_preview_recipe', ok: true, result: RESULT })).toBeNull();
        expect(proposalFromToolCall({ name: 'app_propose_column', ok: false, result: RESULT })).toBeNull();
        expect(proposalFromToolCall({ name: 'app_propose_column', ok: true, result: '{"proposal": {"name": "x' })).toBeNull();
        expect(proposalFromToolCall({ name: 'app_propose_column', ok: true, result: JSON.stringify({ ok: false, errors: ['no'] }) })).toBeNull();
    });

    it('reaches the editor of its own model table only, until it is dismissed', () => {
        const own = renderHook(() => useColumnProposals('tbl_mod001'));
        const other = renderHook(() => useColumnProposals('tbl_mod002'));
        const p = proposalFromToolCall({ name: 'app_propose_column', ok: true, result: RESULT }) as NonNullable<ReturnType<typeof proposalFromToolCall>>;
        act(() => publishColumnProposal(p));
        expect(own.result.current).toHaveLength(1);
        expect(other.result.current).toHaveLength(0);
        act(() => publishColumnProposal({ ...p, expr: 'amount * 100', at: 9 }));
        expect(own.result.current.map((x) => x.expr)).toEqual(['amount * 100']);
        act(() => dismissColumnProposal(own.result.current[0]));
        expect(own.result.current).toHaveLength(0);
    });

    it('is still there after a reload of the page, until it is used or dismissed', async () => {
        const p = proposalFromToolCall({ name: 'app_propose_column', ok: true, result: RESULT }) as NonNullable<ReturnType<typeof proposalFromToolCall>>;
        act(() => publishColumnProposal(p));
        vi.resetModules();
        const again = await import('./columnProposals');
        const after = renderHook(() => again.useColumnProposals('tbl_mod001'));
        expect(after.result.current.map((x) => [x.name, x.expr, x.filled])).toEqual([['big', 'amount * 10', 30]]);
        act(() => again.dismissColumnProposal(after.result.current[0]));
        vi.resetModules();
        const third = await import('./columnProposals');
        expect(renderHook(() => third.useColumnProposals('tbl_mod001')).result.current).toHaveLength(0);
    });
});
