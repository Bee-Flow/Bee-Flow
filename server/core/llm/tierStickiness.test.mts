import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideTier, isDowngrade, promptPrefixTokens, stickyTier, type StickySettings, type PreviousTurnTier } from './tierStickiness.mts';

const ON: StickySettings = { sticky: true, downgradeIdleMs: 300_000, escalateMin: 0.6 };
const NOW = 1_800_000_000_000;
const POOL = ['fast', 'thinking', 'deep_thinking', 'writer', 'standard', 'vision'];

function prev(tier: string, extra: Partial<PreviousTurnTier> = {}): PreviousTurnTier {
    return { tier, model: `m-${tier}`, at: NOW - 30_000, prefixTokens: 30_000, ...extra };
}

function decide(previous: PreviousTurnTier | null, tier: string, method = 'llm', extra: Record<string, unknown> = {}) {
    return decideTier({ previous, classified: { tier, method, ...(extra.score !== undefined ? { score: extra.score as number } : {}) }, pool: POOL, now: NOW, settings: ON, ...extra });
}

test('the first turn of a conversation takes the classifier pick', () => {
    assert.deepEqual(decide(null, 'thinking'), { tier: 'thinking', held: false, reason: 'first-turn' });
});

test('sticky off: every turn takes the classifier pick', () => {
    const d = decideTier({ previous: prev('deep_thinking'), classified: { tier: 'fast', method: 'shortcut' }, pool: POOL, now: NOW, settings: { ...ON, sticky: false } });
    assert.deepEqual(d, { tier: 'fast', held: false, reason: 'off' });
});

test('a warm conversation is not moved down to a cheaper tier', () => {
    const d = decide(prev('deep_thinking'), 'fast', 'shortcut');
    assert.equal(d.tier, 'deep_thinking');
    assert.equal(d.held, true);
    assert.equal(d.reason, 'cache-warm');
    assert.equal(decide(prev('deep_thinking'), 'thinking').tier, 'deep_thinking');
});

test('a move down is allowed once the cache is cold, the prefix tiny, or the context compacted', () => {
    assert.deepEqual(decide(prev('thinking', { at: NOW - 301_000 }), 'fast'), { tier: 'fast', held: false, reason: 'cache-cold' });
    assert.deepEqual(decide(prev('thinking', { prefixTokens: 600 }), 'fast'), { tier: 'fast', held: false, reason: 'small-prefix' });
    assert.equal(decide(prev('thinking', { prefixTokens: 600 }), 'fast', 'llm', { cacheMinTokens: 512 }).tier, 'thinking');
    assert.deepEqual(decide(prev('thinking'), 'fast', 'llm', { compacted: true }), { tier: 'fast', held: false, reason: 'compacted' });
});

test('an idle limit of 0 never moves down on idleness alone', () => {
    const d = decideTier({ previous: prev('thinking', { at: NOW - 86_400_000 }), classified: { tier: 'fast', method: 'llm' }, pool: POOL, now: NOW, settings: { ...ON, downgradeIdleMs: 0 } });
    assert.equal(d.tier, 'thinking');
});

test('a self-hosted runtime never moves down, even when idle', () => {
    const d = decide(prev('thinking', { at: NOW - 3_600_000 }), 'fast', 'llm', { providerIsLocal: true });
    assert.deepEqual(d, { tier: 'thinking', held: true, reason: 'local-runtime' });
});

test('a confident heavier verdict escalates; a weak classify-service score does not', () => {
    assert.deepEqual(decide(prev('fast'), 'deep_thinking', 'llm'), { tier: 'deep_thinking', held: false, reason: 'escalate' });
    assert.deepEqual(decide(prev('fast'), 'thinking', 'classifier', { score: 0.45 }), { tier: 'fast', held: true, reason: 'not-confident' });
    assert.equal(decide(prev('fast'), 'thinking', 'classifier', { score: 0.8 }).tier, 'thinking');
    assert.equal(decide(prev('fast'), 'thinking', 'heuristic').tier, 'thinking');
});

test('a sideways move (to writer or Flow) needs a confident verdict too', () => {
    assert.deepEqual(decide(prev('thinking'), 'writer', 'llm'), { tier: 'writer', held: false, reason: 'switch' });
    assert.equal(decide(prev('thinking'), 'writer', 'classifier', { score: 0.5 }).tier, 'thinking');
});

test('a tier no longer offered is not held', () => {
    assert.deepEqual(decide(prev('custom:x'), 'fast'), { tier: 'fast', held: false, reason: 'previous-not-offered' });
});

test('images in the history keep the picture tier unless the pick sees images', () => {
    assert.deepEqual(decide(prev('vision'), 'thinking', 'llm', { imagesInHistory: true }), { tier: 'vision', held: true, reason: 'images-in-history' });
    assert.equal(decide(prev('vision'), 'thinking', 'llm', { imagesInHistory: true, classifiedSeesImages: true }).tier, 'thinking');
});

test('isDowngrade: to fast is always down; lateral tiers are not ranked', () => {
    assert.equal(isDowngrade('writer', 'fast'), true);
    assert.equal(isDowngrade('deep_thinking', 'thinking'), true);
    assert.equal(isDowngrade('thinking', 'writer'), false);
    assert.equal(isDowngrade('fast', 'thinking'), false);
});

test('stickyTier looks up the runtime and vision only for a change, and fails to "no"', async () => {
    const tiers = { fast: { modelId: 'small' }, thinking: { modelId: 'big' }, vision: { modelId: 'eyes' } };
    const calls: string[] = [];
    const deps = {
        settings: ON, now: () => NOW,
        isLocalModel: async (id: string) => { calls.push(`local:${id}`); return true; },
        modelAcceptsImages: async (id: string) => { calls.push(`img:${id}`); throw new Error('down'); },
    };
    const same = await stickyTier({ previous: prev('thinking', { model: 'big' }), classified: { tier: 'thinking', method: 'llm' }, tiers }, deps);
    assert.equal(same.tier, 'thinking');
    assert.deepEqual(calls, []);

    const down = await stickyTier({ previous: prev('thinking', { model: 'big', at: NOW - 3_600_000 }), classified: { tier: 'fast', method: 'llm' }, tiers }, deps);
    assert.deepEqual(down, { tier: 'thinking', held: true, reason: 'local-runtime' });
    assert.deepEqual(calls, ['local:big']);

    const pic = await stickyTier({ previous: prev('vision', { model: 'eyes' }), classified: { tier: 'thinking', method: 'llm' }, tiers }, deps);
    assert.equal(pic.reason, 'images-in-history');
});

test('promptPrefixTokens counts the cached part once, whichever way the provider reports it', () => {
    assert.equal(promptPrefixTokens({ prompt_tokens: 100, cached_tokens: 900, cache_creation_tokens: 50 }), 1050);
    assert.equal(promptPrefixTokens({ prompt_tokens: 1000, cached_tokens: 800, prompt_includes_cache: true }), 1000);
    assert.equal(promptPrefixTokens(null), 0);
});
