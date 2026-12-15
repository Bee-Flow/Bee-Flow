import { afterEach, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { reusableStepRequests as steps } from './reusableStepRequests';

afterEach(() => vi.unstubAllGlobals());

it('keeps the selected step in one path segment and sends the intended action once', async () => {
    const calls = stubRecordingFetch(() => jsonResponse({ ok: true }));
    const id = 'group/a?b';
    await steps.listSteps();
    await steps.createStep({ title: 'Invoices' });
    await steps.getStep(id);
    await steps.updateStep(id, { icon: null });
    await steps.setStepSharing(id, { isPublished: false });
    await steps.setStepExpose(id, false);
    await steps.testStep(id, { name: 'sample' });
    await steps.listStepVersions(id);
    await steps.publishStep(id);
    await steps.deleteStep(id);
    const path = '/api/step/group%2Fa%3Fb';
    expect(calls.map(c => [c.method, new URL(c.url, 'https://example.invalid').pathname, c.body])).toEqual([
        ['GET', '/api/step', undefined],
        ['POST', '/api/step', { title: 'Invoices' }],
        ['GET', path, undefined],
        ['PUT', path, { icon: null }],
        ['PUT', path + '/sharing', { isPublished: false }],
        ['PUT', path + '/expose', { exposeAsTool: false }],
        ['POST', path + '/test', { inputs: { name: 'sample' } }],
        ['GET', path + '/versions', undefined],
        ['POST', path + '/publish', undefined],
        ['DELETE', path, undefined],
    ]);
});

it('keeps a missing step service distinct from a refused write', async () => {
    stubRecordingFetch(call => call.method === 'GET'
        ? jsonResponse({ error: 'Disabled' }, 404)
        : jsonResponse({ error: 'Not an editor', code: 'not_allowed' }, 403));
    await expect(steps.listSteps()).rejects.toMatchObject({ status: 404, message: 'Disabled' });
    await expect(steps.publishStep('a')).rejects.toMatchObject({ status: 403, code: 'not_allowed' });
});
