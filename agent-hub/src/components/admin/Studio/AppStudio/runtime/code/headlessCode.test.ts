import { afterEach, describe, expect, it } from 'vitest';
import { _resetHeadlessCode, headlessCalls, headlessCode, setHeadlessCode } from './headlessCode';

afterEach(() => _resetHeadlessCode());

describe('a code component drawn on its own in the headless renderer', () => {
    it('keeps the build, the runtime and the mocks of the payload, and shows its calls to the render service', () => {
        const code = setHeadlessCode({ appId: 'app_1', artifacts: { 'sha256:a': 'bundle', 'sha256:b': 3 }, mocks: { events: { go: 1 } } }, 'runtime');
        expect(code).toEqual({ appId: 'app_1', artifacts: { 'sha256:a': 'bundle' }, runtime: 'runtime', mocks: { events: { go: 1 } } });
        expect(headlessCode()).toBe(code);
        headlessCalls().push({ op: 'emit', name: 'go' });
        expect(window.__bfCodeCalls).toEqual([{ op: 'emit', name: 'go' }]);
    });

    it('is nothing without a usable payload, so every other page draws as before', () => {
        expect(setHeadlessCode(undefined, null)).toBeNull();
        expect(setHeadlessCode({ appId: 3, artifacts: {} }, null)).toBeNull();
        expect(headlessCode()).toBeNull();
    });
});

describe('the draw signal the render service waits for', () => {
    it('is set when the frame drew or failed, only on the headless page', async () => {
        const { noteHeadlessDraw } = await import('./headlessCode');
        delete window.__bfCodeDraw;
        noteHeadlessDraw({ ok: true });
        expect(window.__bfCodeDraw).toBeUndefined();
        setHeadlessCode({ appId: 'app_1', artifacts: {} }, null);
        noteHeadlessDraw({ ok: false, message: 'boom' });
        expect(window.__bfCodeDraw).toEqual({ ok: false, message: 'boom' });
    });
});
