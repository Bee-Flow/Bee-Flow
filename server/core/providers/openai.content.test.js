/**
 * Contract tests — content parts and images reaching OpenAI / Azure OpenAI.
 *
 * Run: node --test core/providers/openai.content.test.js
 *
 * Both APIs 400 the whole request on a part type or key they do not know, and
 * the offending part stays in history, so the conversation never recovers.
 * And our own storage URLs cannot be fetched by the provider at all.
 */

const { test } = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-session-secret-0123456789abcdef';

const { useLocalStorage } = require('../../testUtils/localStorage');

// The real storageStore on its local-disk backend, in a temp directory.
const storage = useLocalStorage();
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
test.before(async () => {
    await storage.ready();
    await storage.put('users/u1/uploads/upload_1_abcd.png', PNG_BYTES, 'image/png');
});
test.after(storage.close);

const { generateTempDownloadUrl } = require('../../utils/tempDownloadUrl');
const OpenAIProvider = require('./openai');
const AzureProvider = require('./azure');
const { toResponsesPart, toCompletionsContent } = require('./openaiContent');

const { capture } = require('../../testUtils/openaiCapture.mts');

const PDF_B64 = Buffer.from('%PDF-1.7 fake').toString('base64');

function mixedHistory() {
    return [
        { role: 'system', content: 'be helpful' },
        {
            role: 'user',
            content: [
                { type: 'text', text: 'what is in these', cache_control: { type: 'ephemeral' } },
                { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
                { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF_B64 } },
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } },
            ],
        },
        { role: 'assistant', content: [{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: 'a cat and a pdf' }] },
        { role: 'user', content: 'thanks' },
    ];
}

test('Responses: every part arrives in its Responses shape, nothing foreign passes through', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    await provider.chat('k', null, 'gpt-5.6-terra', mixedHistory(), {});

    const [, user, assistant] = captured.responses.input;
    assert.deepStrictEqual(user.content, [
        { type: 'input_text', text: 'what is in these' },
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA', detail: 'auto' },
        { type: 'input_file', filename: 'document.pdf', file_data: `data:application/pdf;base64,${PDF_B64}` },
        { type: 'input_image', image_url: 'data:image/jpeg;base64,BBBB', detail: 'auto' },
    ]);
    // The assistant's own turn is output; input_text there is a 400.
    assert.deepStrictEqual(assistant.content, [{ type: 'output_text', text: 'a cat and a pdf' }]);
});

test('Chat Completions: the same history becomes text / image_url / file parts', async () => {
    const provider = new OpenAIProvider();
    const captured = capture(provider);
    await provider.chat('k', null, 'gpt-4o', mixedHistory(), { useChatCompletions: true });

    const [, user, assistant] = captured.completions.messages;
    assert.deepStrictEqual(user.content, [
        { type: 'text', text: 'what is in these' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        { type: 'file', file: { filename: 'document.pdf', file_data: `data:application/pdf;base64,${PDF_B64}` } },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBBB' } },
    ]);
    assert.deepStrictEqual(assistant.content, [{ type: 'text', text: 'a cat and a pdf' }]);
});

test('clean Chat Completions content is handed on untouched', () => {
    const content = [{ type: 'text', text: 'hi' }, { type: 'image_url', image_url: { url: 'https://x/y.png', detail: 'low' } }];
    assert.strictEqual(toCompletionsContent(content, 'user'), content);
});

test('an unknown part is dropped rather than sent', () => {
    assert.strictEqual(toResponsesPart({ type: 'video', url: 'x' }, 'user'), null);
    assert.deepStrictEqual(toCompletionsContent([{ type: 'text', text: 'a' }, { type: 'video' }], 'user'), [{ type: 'text', text: 'a' }]);
});

for (const [label, make] of [['OpenAI', () => new OpenAIProvider()], ['Azure', () => new AzureProvider()]]) {
    test(`${label}: our own signed storage URL is sent as bytes, history left alone`, async () => {
        const provider = make();
        const captured = capture(provider);
        const url = generateTempDownloadUrl('users/u1/uploads/upload_1_abcd.png', 900);
        const messages = [{ role: 'user', content: [{ type: 'text', text: 'wat staat hier' }, { type: 'image_url', image_url: { url, detail: 'auto' } }] }];

        await provider.chat('k', 'https://x.openai.azure.com', 'gpt-5.6-terra', messages, {});

        const img = captured.responses.input[0].content[1];
        assert.strictEqual(img.type, 'input_image');
        assert.strictEqual(img.image_url, `data:image/png;base64,${PNG_BYTES.toString('base64')}`);
        assert.ok(messages[0].content[1].image_url.url.includes('/api/storage/tmp/'), 'caller history not rewritten');
    });
}

test('hosted video accepts only bounded OpenAI file IDs', () => {
    const video = file_id => toResponsesPart({ type: 'input_video_reference', execution: 'server', file_id }, 'user', false, true);
    assert.strictEqual(video('file-123_AB-z').file_id, 'file-123_AB-z');
    for (const id of ['file-', 'file-x/y', 'file-x\n', 'file-' + 'a'.repeat(10000), null]) {
        assert.throws(() => video(id), /video file ID/);
    }
});

test('inline audio validates the bounded MIME header without scanning the payload', () => {
    const audio = audio_url => toResponsesPart({ type: 'input_audio', audio_url }, 'user', true);
    const valid = 'data:audio/x-wav;base64,YQ==';
    assert.deepStrictEqual(audio(valid), { type: 'input_audio', audio_url: valid });
    for (const url of ['data:audio/;base64,YQ==', 'data:audio/mp3;base64,', 'data:audio/a b;base64,YQ==',
        'data:audio/' + 'a'.repeat(10000) + ';base64,YQ==', 'https://example.org/a.mp3']) {
        assert.strictEqual(audio(url), null);
    }
});
