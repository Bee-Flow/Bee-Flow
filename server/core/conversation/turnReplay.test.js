const test = require('node:test');
const assert = require('node:assert/strict');
const { publisher, reader } = require('./turnReplay.mts');

const owner = { id: 'alice', organizationId: 'org' };
async function replayContract(writerStore, readerStore) {
    const source = await publisher(owner, writerStore);
    const replay = reader(owner, source.token, readerStore);
    assert.ok(await replay.exists());
    assert.equal(await reader({ ...owner, organizationId: 'other' }, source.token, readerStore).exists(), false);
    await replay.attach();
    assert.equal((await source.status()).live, true);
    source.record('content', { text: 'first' });
    const next = source.record('content', { text: 'second' });
    await source.flush();
    assert.deepEqual(await replay.read(1), [next]);
    source.record('done', {});
    await source.finish();
    assert.deepEqual((await replay.read(2)).map(f => f.event), ['done', 'turn_end']);
    await replay.stop();
    assert.equal((await source.status()).stop, true);
}

test('replay starts inside a batch and preserves the terminal frame', async () => {
    await replayContract(null, null);
});

test('separate connections share encrypted frames through an isolated Redis socket',
    { skip: !process.env.TEST_REPLAY_REDIS_SOCKET }, async t => {
        const Redis = require('ioredis');
        const a = new Redis({ path: process.env.TEST_REPLAY_REDIS_SOCKET });
        const b = new Redis({ path: process.env.TEST_REPLAY_REDIS_SOCKET });
        t.after(() => { a.disconnect(); b.disconnect(); });
        await replayContract(a, b);
    });
