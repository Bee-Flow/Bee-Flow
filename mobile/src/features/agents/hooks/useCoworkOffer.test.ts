import { renderHook } from '@testing-library/react-native';
import { createStore } from 'zustand/vanilla';

import type { ChatMessage } from '@/features/chat';
import { emptyAgentTurn } from '@/shared/stream';

import { useCoworkOffer } from './useCoworkOffer';

jest.mock('@/shared/markdown/Markdown', () => ({ Markdown: () => null }));

const store = (weekday: number | null) => createStore(() => ({ ...emptyAgentTurn(), coworkWeekday: weekday }));
// Newest first, as the transcript keeps them.
const MESSAGES: ChatMessage[] = [
    { id: 'a2', role: 'assistant', content: 'Done.' },
    { id: 'u2', role: 'user', content: 'Send me the totals' },
    { id: 'u1', role: 'user', content: 'Older question' },
];

it('offers the last thing the person asked, with the weekday Cowork noticed', async () => {
    const { result } = await renderHook(() => useCoworkOffer(store(1), false, MESSAGES));
    expect(result.current).toEqual({ id: 'u2', weekday: 1, brief: 'Send me the totals' });
});

it('offers nothing when Cowork noticed nothing, while an answer is written, or with no question', async () => {
    expect((await renderHook(() => useCoworkOffer(store(null), false, MESSAGES))).result.current).toBeNull();
    expect((await renderHook(() => useCoworkOffer(store(1), true, MESSAGES))).result.current).toBeNull();
    expect((await renderHook(() => useCoworkOffer(store(1), false, []))).result.current).toBeNull();
});
