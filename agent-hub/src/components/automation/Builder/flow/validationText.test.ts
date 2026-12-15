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

it('speaks about lists while keeping the original diagnostic and target path', () => {
    const issues = [
        { path: 'steps[a].arrayRef', code: 'aggregate.arrayRef_missing', message: 'arrayRef' },
        { path: 'steps[a].field', code: 'aggregate.field_missing', message: 'field' },
    ];
    const result = validationText({ warnings: issues }, (_key, fallback) => String(fallback));
    expect(result?.warnings?.map(r => r.message)).toEqual(['Choose a source list.', 'Select a field in each item.']);
    expect(result?.warnings?.map(r => [r.code, r.path])).toEqual(issues.map(r => [r.code, r.path]));
});
