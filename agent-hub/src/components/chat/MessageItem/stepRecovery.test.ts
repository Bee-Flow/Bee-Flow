// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { recoveredSteps } from './stepRecovery';

describe('recoveredSteps', () => {
    it('counts a refused call as recovered when the same tool then did its job', () => {
        const names = ['office_edit', 'office_edit', 'office_inspect'];
        expect([...recoveredSteps(names, ['failed', 'done', 'done'])]).toEqual([0]);
    });
    it('keeps a failure that nothing after it made good', () => {
        expect([...recoveredSteps(['office_edit', 'office_edit'], ['done', 'failed'])]).toEqual([]);
        expect([...recoveredSteps(['office_edit', 'office_inspect'], ['failed', 'done'])]).toEqual([]);
    });
    it('does not count a later call that was still running or failed too', () => {
        expect([...recoveredSteps(['a', 'a', 'a'], ['failed', 'failed', 'running'])]).toEqual([]);
    });
    it('recovers every earlier refusal when one later call succeeded', () => {
        expect([...recoveredSteps(['a', 'a', 'a'], ['failed', 'failed', 'done'])]).toEqual([0, 1]);
    });
});
