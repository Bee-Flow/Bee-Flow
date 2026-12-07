/**
 * The default system prompt of a direct chat (./systemPrompt.js), used when
 * the administrator configured none: the model is Bee, as on the screens, and
 * is told it is an AI assistant.
 *
 * Run: cd server && node --test usecases/ai/directChat/systemPrompt.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_SYSTEM_PROMPT, defaultSystemPrompt } = require('./systemPrompt');

test('the default prompt names the assistant Bee and says it is an AI assistant', () => {
    const first = DEFAULT_SYSTEM_PROMPT.split('\n')[0];
    assert.match(first, /^You are Bee — /);
    assert.match(first, /\bAI assistant\b/);
    assert.match(first, /Bee Flow/, 'the product it works in is still named');
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /BeeFlow/);
});

test('the prompt carries the rules for complete, well finished answers', () => {
    const rules = {
        'answer first': 'the first sentence answers the question',
        'tables only for comparisons': 'a table only for a real comparison',
        'false premise': 'A question built on something untrue: correct it',
        'wrong correction': 'say what their number would mean',
        'no invented sources': 'Never invent a source or a quote',
        'labelled alternative source': 'offer a close real source as a labelled alternative',
        'safety questions': 'add the warning signs that need urgent help',
        'one follow-up question': 'ask the one follow-up question that would change the advice',
        'math only between dollars': 'LaTeX only between dollar signs',
        'no bracket LaTeX': 'never in \\[ \\], \\( \\) or bare brackets',
        'money calculation': 'give the formula, the filled-in numbers, then the result',
        'file description from the result': 'Describe a built file only by what the tool result reports',
        'signature placeholder': '"[your name]", "[je naam]"',
        'no account or role as signature': 'never an account name, role, server or product name',
        'no invented recipient': 'never inventions',
        'interfaces without being asked': 'use it on your own, without being asked',
    };
    for (const [rule, text] of Object.entries(rules)) {
        assert.ok(DEFAULT_SYSTEM_PROMPT.includes(text), rule);
    }
});

test('files are still built at once, without asking first', () => {
    assert.ok(DEFAULT_SYSTEM_PROMPT.includes('NEVER a question first'));
});

test('the rest of the prompt is still there', () => {
    for (const heading of ['## Core Principles', '## Formatting & Rich Output']) {
        assert.ok(DEFAULT_SYSTEM_PROMPT.includes(heading), heading);
    }
});

test('several small pictures come from one sheet that is cut up, one crop per slide', () => {
    assert.match(DEFAULT_SYSTEM_PROMPT, /make ONE sheet, not one image per picture, and never put the same picture on several slides/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /cut each panel out with crop_image/);
});

test('a change to the person\'s own file keeps their file: a short pointer to the office tools; create_* only for new files', () => {
    assert.match(DEFAULT_SYSTEM_PROMPT, /Change it in the file itself with `office_inspect` and `office_edit`; their descriptions say how, formatting and pictures included/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /Never rebuild it with create_word_document/, 'the how lives in the tool descriptions, built per format');
    assert.match(DEFAULT_SYSTEM_PROMPT, /The create_\* tools are for NEW files and for files Bee Flow built; a completely new look is a new file, made only on request/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /its `document_download` loses the workbook's formatting, so only when they ask for that copy/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /rebuild the WHOLE workbook \(every sheet, every row\)/, 'an uploaded workbook is never rebuilt');
});

test('an uploaded workbook opens in the file panel; the analysis copy never opens by itself and is only for analysis', () => {
    const at = DEFAULT_SYSTEM_PROMPT.indexOf('An UPLOADED workbook');
    assert.ok(at > 0, 'the sentence is there');
    const sentence = DEFAULT_SYSTEM_PROMPT.slice(at, DEFAULT_SYSTEM_PROMPT.indexOf('A NEW tab', at));
    assert.match(sentence, /opens in the file panel and is changed with office_edit/);
    assert.match(sentence, /it never opens by itself/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /side panel/i, 'the stable prompt does not say an upload is imported into a side panel');
    assert.ok(sentence.length < 450, `the sentence is ${sentence.length} characters`);
});

test('the prompt itself sets no form of address: the reply rule follows the person\'s "u" (core/llm/promptStyle.js)', () => {
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /never "u"/);
});

test('the prompt names no place of the app in English: the model copies the name into an answer in another language', () => {
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /Documents button|to Documents|in (Studio → )?Documents\b/);
});

test('a document that is no longer open beside the chat does not make earlier confirmed changes doubtful', () => {
    const { NOT_SHARED } = require('../../../core/documents/aiDocumentScope');
    for (const text of [DEFAULT_SYSTEM_PROMPT, NOT_SHARED]) {
        assert.match(text, /earlier in this chat[^.]*tool result[^.]*confirmed[^.]*stands/i, 'an earlier change its tool result confirmed stands');
        assert.match(text, /never (call|question)|do not (call|question)/i);
    }
});

test('a document is opened beside a direct chat with the + in the message box or an @ mention: there is no button above it', () => {
    const { NOT_SHARED, notSharedAnswer } = require('../../../core/documents/aiDocumentScope');
    for (const text of [DEFAULT_SYSTEM_PROMPT, NOT_SHARED, notSharedAnswer(['Budget.xlsx'])]) {
        assert.doesNotMatch(text, /button above/, 'the header button is only in an agent chat');
        assert.match(text, /with the \+ in the message box, or by typing @ and its name/);
    }
});

test('the web page builder rules are in the prompt only when create_webpage is offered (the webpages licence)', () => {
    assert.equal(defaultSystemPrompt({ webpageBuilder: true }), DEFAULT_SYSTEM_PROMPT);
    const without = defaultSystemPrompt({ webpageBuilder: false });
    assert.doesNotMatch(without, /Always use create_webpage|webpage_db_exec|webpage_file_write/);
    assert.match(without, /create_webpage\) is not offered in this chat/);
    assert.match(without, /do not refuse: build what your tools can/);
    assert.match(without, /Do not emit ```html-app``` blocks/);
    assert.ok(without.includes('### Documents — call create_document'), 'the rest of the prompt stays');
    assert.ok(without.includes('## Tool Usage'), 'the rest of the prompt stays');
});

test('the model never offers to check a knowledge base: a direct chat has no kb_search, the matching passages are added for it', () => {
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /offer to check the web or the user's knowledge base/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /\[ATTACHED KNOWLEDGE BASES\] or \[PROJECT KNOWLEDGE BASE\]/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /Unless a kb_search tool is offered, you cannot search a knowledge base yourself, so never offer to check one/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /search the web yourself instead of offering to/);
});

test('a built workbook is changed with office_edit, a new sheet included; only a new chart is a same-title rebuild', () => {
    const { SPREADSHEET_TOOLS } = require('../../../integrations/spreadsheetTools');
    const description = SPREADSHEET_TOOLS[0].function.description;
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /adds a sheet or a chart to a workbook you built rebuilds/);
    assert.doesNotMatch(description, /A workbook this chat built, or one the person attached, is changed with office_edit, never rebuilt/);
    for (const text of [DEFAULT_SYSTEM_PROMPT, description]) {
        assert.match(text, /only a new chart, which office_edit cannot make/);
    }
    assert.match(description, /A workbook the person attached is changed with office_edit, never rebuilt/);
});

test('a picture in a designed document is an asset ref, never data: bytes, as the document tools say', () => {
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /or a `data:` URL for a logo/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /A picture is an asset ref \(`<img src="asset:img_…">`[^)]*\), never image bytes in a `data:` URL/);
});
