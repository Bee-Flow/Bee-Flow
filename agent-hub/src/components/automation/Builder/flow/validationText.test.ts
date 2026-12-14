// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validationText } from './validationText';

describe('validation messages for the editor', () => {
    it('keeps the exact field and severity and preserves unfamiliar diagnostics', () => {
        const known = { path: 'triggers[extra].schedule.cron', blockedAt: 'activate', code: 'trigger.schedule_missing', message: 'Missing' };
        const other = { path: 'steps[upload].data', code: 'app.diagnostic', message: 'Original detail' };
        const result = validationText({ warnings: [known, other] }, (key) => String(key));
        expect(result?.warnings?.[0]).toEqual({
            ...known, message: 'automations.issue.trigger.schedule_missing', hint: 'automations.issue.trigger.schedule_missing_hint',
        });
        expect(result?.warnings?.[1]).toBe(other);
        expect(known.message).toBe('Missing');
    });
});
