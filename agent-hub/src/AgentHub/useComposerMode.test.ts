import { act, renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The hub's composer asks for the agents Cowork may run as only once someone
// switches to Cowork: asking on every page load cost a refused request for
// everyone who may not manage agents. Switching to Cowork from an agent chat
// still hands the work to that agent once the list is there.

const { composer } = vi.hoisted(() => ({
    composer: { enabledSeen: [] as boolean[], agents: [] as { id: string }[], setAgentId: vi.fn() },
}));
vi.mock('../components/cowork/useCoworkComposer', () => ({
    default: ({ enabled = true }: { enabled?: boolean } = {}) => {
        composer.enabledSeen.push(enabled);
        return { agents: enabled ? composer.agents : [], setAgentId: composer.setAgentId };
    },
}));
vi.mock('../components/shared/Toast', () => ({ toast: { success: vi.fn() } }));

import useComposerMode from './useComposerMode';

beforeEach(() => {
    composer.enabledSeen.length = 0;
    composer.agents = [{ id: 'ag1' }];
    composer.setAgentId.mockReset();
});

describe('useComposerMode', () => {
    it('does not load the Cowork agents while the composer is a chat', () => {
        renderHook(() => useComposerMode());
        expect(composer.enabledSeen.every((e) => e === false)).toBe(true);
    });

    it('loads them on the switch to Cowork, and seeds the agent of the chat', () => {
        const { result, rerender } = renderHook(() => useComposerMode());
        act(() => result.current.setCoworkModeForAgent('cowork', 'ag1'));
        rerender();
        expect(composer.enabledSeen.at(-1)).toBe(true);
        expect(composer.setAgentId).toHaveBeenCalledWith('ag1');
    });

    it('does not seed an agent Cowork does not offer', () => {
        const { result, rerender } = renderHook(() => useComposerMode());
        act(() => result.current.setCoworkModeForAgent('cowork', 'other'));
        rerender();
        expect(composer.setAgentId).not.toHaveBeenCalled();
    });
});
