import { describe, expect, it } from 'vitest';
import { hasPrivacyInfoOf, stepsInTraceOf } from './answerFacts';
import type { ChatMessage } from './messageTypes';

const answer = (over: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'a', role: 'assistant', content: 'Done.', ...over } as ChatMessage);

describe('where a message puts its steps', () => {
    it('a finished answer with text: in the panel', () => {
        expect(stepsInTraceOf(answer(), false)).toBe(true);
    });

    it('above while written, after an error, a stop, the length limit, an interrupted turn, in simple mode and without text', () => {
        expect(stepsInTraceOf(answer({ isStreaming: true }), false)).toBe(false);
        expect(stepsInTraceOf(answer({ isError: true }), false)).toBe(false);
        expect(stepsInTraceOf(answer({ stopped: true }), false)).toBe(false);
        expect(stepsInTraceOf(answer({ lengthLimited: true }), false)).toBe(false);
        expect(stepsInTraceOf(answer({ interrupted: true }), false)).toBe(false);
        expect(stepsInTraceOf(answer(), true)).toBe(false);
        expect(stepsInTraceOf(answer({ content: '' }), false)).toBe(false);
    });
});

describe('whether a message has privacy information to explain', () => {
    it('a count, a raw payload or an attachment the scan could not finish is enough on its own', () => {
        expect(hasPrivacyInfoOf(answer())).toBe(false);
        expect(hasPrivacyInfoOf(answer({ tokenisationInfo: { count: 1 } }))).toBe(true);
        expect(hasPrivacyInfoOf(answer({ tokenisationInfo: { count: 0, tokenMap: {} } }))).toBe(true);
        expect(hasPrivacyInfoOf(answer({ tokenisationInfo: { count: 0, attachments: [{ timeout: true }] } }))).toBe(true);
    });
});
