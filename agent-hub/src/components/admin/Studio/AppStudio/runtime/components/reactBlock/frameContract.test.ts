import { describe, expect, it } from 'vitest';
import { SEALED_HELPER_CSS } from '@/marketing/reactBlock/frameDoc';
import { EMIT_TIMEOUT_MS } from '@/marketing/reactBlock/runtime/emitter';
import { FRAME_VARIABLES } from '../customBlock/blockTheme';
import { REACT_BLOCK_FRAME_CONTRACT } from './frameContract';
import { EVENT_RATE_MAX, EVENT_RATE_WINDOW_MS, EVENT_VALUE_MAX_BYTES } from './frameEvents';

describe('the react_block frame contract', () => {
    it('names every theme variable the frame gets, and no other', () => {
        const named = new Set(REACT_BLOCK_FRAME_CONTRACT.match(/--bf-[a-z-]+[a-z]/g));
        const given = new Set(FRAME_VARIABLES.map(([, name]) => name));
        expect([...named].sort()).toEqual([...given].sort());
    });

    it('names every helper class the sealed frame defines', () => {
        const defined = new Set(SEALED_HELPER_CSS.match(/\.bf-[a-z-]+[a-z]/g));
        for (const cls of defined) expect(REACT_BLOCK_FRAME_CONTRACT).toContain(cls);
    });

    it('states the emit limits the runtime enforces', () => {
        expect(REACT_BLOCK_FRAME_CONTRACT).toContain(`at most ${EVENT_VALUE_MAX_BYTES / 1024} KB`);
        expect(REACT_BLOCK_FRAME_CONTRACT).toContain(`at most ${EVENT_RATE_MAX} events per ${EVENT_RATE_WINDOW_MS === 1000 ? 'second' : `${EVENT_RATE_WINDOW_MS} ms`}`);
        expect(REACT_BLOCK_FRAME_CONTRACT).toContain(`after ${EMIT_TIMEOUT_MS / 60_000} minutes without an answer`);
        expect(REACT_BLOCK_FRAME_CONTRACT).toContain('Promise<{ ok: boolean }>');
    });
});
