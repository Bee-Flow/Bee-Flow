import { afterEach, expect, it, vi } from 'vitest';
import { jsonAnswer } from '@/test/http';
import { goLiveApi, goLivePreviewKey } from './goLiveApi';

afterEach(() => vi.unstubAllGlobals());

it('keeps the stored, organisation-wide and selected groups separate in the preview cache', () => {
    const key = (groups?: string[]) => goLivePreviewKey('app', groups);
    expect(key()).not.toEqual(key([]));
    expect(key([])).not.toEqual(key(['a']));
    expect(key(['a', 'b'])).toEqual(key(['b', 'a']));
    expect(key(['a', 'b']).slice(0, 2)).toEqual(key());
});

it('asks for every line in batches that fit the approval, retaining the exact audience and version', async () => {
    const requests: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
        requests.push(JSON.parse(String(init?.body)));
        return jsonAnswer({ ok: true }, 201);
    });
    const keys = Array.from({ length: 201 }, (_, i) => `access_${i}`);
    const publication = { sharedGroups: ['g1'], fingerprint: 'a'.repeat(64) };
    await goLiveApi.askSecondPerson('draft_1', keys, undefined, undefined, publication);
    expect(requests).toEqual([
        { keys: keys.slice(0, 200), ...publication },
        { keys: keys.slice(200), ...publication },
    ]);
});
