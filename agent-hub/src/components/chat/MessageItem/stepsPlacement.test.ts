import { describe, expect, it } from 'vitest';
import { actionsLabel, stepsInTrace } from './stepsPlacement';

const finished = { streaming: false, failed: false, cutOff: false, traceShown: true };

describe('where the steps of an answer are shown', () => {
    it('a finished answer keeps them in "How I got this answer" only', () => {
        expect(stepsInTrace(finished)).toBe(true);
    });

    it('while the answer is being written they stay live above it', () => {
        expect(stepsInTrace({ ...finished, streaming: true })).toBe(false);
    });

    it('an answer that failed or was cut off keeps them above, beside what went wrong', () => {
        expect(stepsInTrace({ ...finished, failed: true })).toBe(false);
        expect(stepsInTrace({ ...finished, cutOff: true })).toBe(false);
    });

    it('where the panel is not shown (no text, simple mode) they stay above, so they never disappear', () => {
        expect(stepsInTrace({ ...finished, traceShown: false })).toBe(false);
    });
});

describe('the number of actions on the panel line', () => {
    it('counts in words, one and more', () => {
        expect(actionsLabel(1, null)).toBe('1 action');
        expect(actionsLabel(3, null)).toBe('3 actions');
    });

    it('takes its words from the dictionary', () => {
        const t = (key: string, fallback?: string, params?: Record<string, unknown>) => (key === 'chat_steps.actions_other' ? `${String(params?.count)} acties` : fallback ?? key);
        expect(actionsLabel(2, t)).toBe('2 acties');
    });
});
