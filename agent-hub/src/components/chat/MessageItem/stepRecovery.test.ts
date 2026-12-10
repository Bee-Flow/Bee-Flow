// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { recoveredSteps } from './stepRecovery';

describe('recoveredSteps', () => {
    it('keeps an Office edit failure when another call succeeds', () => {
        const names = ['office_edit', 'office_edit', 'office_inspect'];
        expect([...recoveredSteps(names, ['failed', 'done', 'done'], ['one.docx', 'two.docx', 'one.docx'])]).toEqual([]);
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
    it('a failed step that a later step on the same file made good is recovered, whatever the tool', () => {
        // read_file refused, then view_file_pages of the same file did the job.
        const names = ['read_file', 'view_file_pages', 'office_edit'];
        const files = ['offer.pdf', 'offer.pdf', 'brief.docx'];
        expect([...recoveredSteps(names, ['failed', 'done', 'done'], files)]).toEqual([0]);
    });
    it("keeps the failure when the answer's last word on that file is the failure", () => {
        const names = ['view_file_pages', 'read_file'];
        expect([...recoveredSteps(names, ['done', 'failed'], ['offer.pdf', 'offer.pdf'])]).toEqual([]);
        expect([...recoveredSteps(['read_file', 'view_file_pages'], ['failed', 'done'], ['a.pdf', 'b.pdf'])]).toEqual([]);
    });
});
