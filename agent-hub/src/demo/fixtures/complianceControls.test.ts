import { describe, expect, it } from 'vitest';
import { ROUTES, createState } from './compliance';

const reads = ROUTES['GET /api/compliance/controls'];
const writes = ROUTES['PUT /api/compliance/controls'];

describe('Compliance policy demo', () => {
    it('saves dormant selections for Meridian and waits for a new assessment on resume', () => {
        const state = createState();
        const ctx = { state, body: {}, params: {}, query: new URLSearchParams() };
        const before = reads(ctx);
        expect(before.organizationId).toBe('org_demo_meridian');
        const paused = writes({ ...ctx, body: { revision: before.revision, enabled: false, frameworks: { gdpr: false } } });
        expect(paused).toMatchObject({ enabled: false });
        const draft = reads(ctx);
        expect(draft.frameworks.find(row => row.id === 'gdpr')).toMatchObject({ active: false, savedEnabled: true, draftEnabled: false });
        expect(ROUTES['GET /api/compliance/checks'](ctx)).toEqual([]);
        expect(ROUTES['GET /api/compliance/overview'](ctx).historical?.captured_at).toBeTruthy();
        expect(writes({ ...ctx, body: { revision: before.revision, enabled: true } })).toHaveProperty('status', 409);
        const resumed = writes({ ...ctx, body: { revision: draft.revision, enabled: true } });
        expect(resumed).toMatchObject({ enabled: true });
        expect(reads(ctx).frameworks.find(row => row.id === 'gdpr')).toMatchObject({ active: false, savedEnabled: false });
        expect(ROUTES['GET /api/compliance/overview'](ctx).last_run_at).toBeNull();
    });
});
