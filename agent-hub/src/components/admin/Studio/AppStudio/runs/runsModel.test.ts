import { describe, expect, it } from 'vitest';
import { actorText, formatCost, formatDuration, statusTone, stepLabel, stepNote } from './runsModel';

const t = (_key: string | undefined, fallback?: unknown, params?: Record<string, unknown> | null) => {
    let s = typeof fallback === 'string' ? fallback : '';
    for (const [k, v] of Object.entries(params ?? {})) s = s.replace(`{${k}}`, String(v));
    return s;
};

describe('runsModel', () => {
    it('durations read as ms, s and minutes', () => {
        expect(formatDuration(340)).toBe('340 ms');
        expect(formatDuration(2500)).toBe('2.5 s');
        expect(formatDuration(42_000)).toBe('42 s');
        expect(formatDuration(125_000)).toBe('2 min 5 s');
        expect(formatDuration(null)).toBe('—');
    });

    it('cost is shown per currency, small amounts with four decimals', () => {
        expect(formatCost({ USD: 0.0021 }, 'en-US')).toBe('$0.0021');
        expect(formatCost({ USD: 1.5, EUR: 0.25 }, 'en-US')).toBe('$1.50 · €0.25');
        expect(formatCost({}, 'en-US')).toBe('—');
    });

    it('status tones and who ran it', () => {
        expect(statusTone('success')).toBe('ok');
        expect(statusTone('error')).toBe('error');
        expect(statusTone('interrupted')).toBe('warning');
        expect(actorText({ kind: 'user', isYou: true }, t)).toBe('You');
        expect(actorText({ kind: 'user', isYou: false, name: 'Vera' }, t)).toBe('Vera');
        expect(actorText({ kind: 'user', isYou: false, name: null }, t)).toBe('A signed-in user');
        expect(actorText({ kind: 'visitor', isYou: false }, t)).toBe('Public visitor');
    });

    it('a step label counts as a person does and names the step by its human name, never steps[0] or its kind', () => {
        expect(stepLabel({ path: 'steps[2]', kind: 'update_record', iteration: null }, t)).toBe('Step 3 · Change a row');
        expect(stepLabel({ path: 'steps[1].then[0]', kind: 'toast', iteration: null }, t)).toBe('Step 2.1 · Show a message');
        expect(stepLabel({ path: '#3', kind: 'create_record', iteration: 1 }, t)).toBe('Step 4 · Add a row · item 2');
    });

    it('a step a test did not really perform says so in a sentence, in a neutral colour; an error stays an error', () => {
        const skipped = (error: string, kind = 'update_record') => stepNote({ status: 'skipped', kind, error, errorCode: null }, t);
        expect(skipped('test: recorded in wouldWrite, nothing written')).toEqual({ text: 'Not really performed in a test: would write rows.', tone: 'neutral' });
        expect(skipped('test: recorded in sent, never sent', 'send_email')).toEqual({ text: 'Not really performed in a test: would send mail.', tone: 'neutral' });
        expect(skipped('client step (runs in the browser; skipped here)', 'toast')?.text).toBe('Not really performed in a test: runs in the browser of whoever uses the app.');
        expect(skipped('test: recorded in effects; run_automation is never run by a test', 'create_record')?.text).toBe('Not really performed in a test: would run “Add a row”.');
        expect(skipped('something new')).toEqual({ text: 'something new', tone: 'neutral' });
        // The code of the skip decides, whatever the English reason says now.
        const coded = (errorCode: string) => stepNote({ status: 'skipped', kind: 'update_record', error: 'reworded by the server', errorCode }, t)?.text;
        expect(coded('skip_test_write')).toBe('Not really performed in a test: would write rows.');
        expect(coded('skip_guard')).toBe('Skipped: the condition of this step is false here.');
        expect(coded('skip_dry_run')).toBe('Not really performed in a trial run: nothing is written or sent.');
        expect(stepNote({ status: 'error', kind: 'update_record', error: 'Row not found', errorCode: 'not_found' }, t)).toEqual({ text: 'Row not found (not_found)', tone: 'error' });
        expect(stepNote({ status: 'ok', kind: 'toast', error: null, errorCode: null }, t)).toBeNull();
    });
});
