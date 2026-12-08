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
    };
    for (const [rule, text] of Object.entries(rules)) {
        assert.ok(DEFAULT_SYSTEM_PROMPT.includes(text), rule);
    }
});

test('the card and form rules are not in the default prompt: they are appended for every prompt (core/conversation/surfaceGuidance.mts)', () => {
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /When the show_ui tool is available|When the ask_user tool is available/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /ask_user|show_ui|show_table/);
});

test('one chart route per chart type: vega-lite for what show_chart cannot draw, mermaid for structure', () => {
    assert.match(DEFAULT_SYSTEM_PROMPT, /chart types show_chart cannot draw \(scatter, heatmap, histogram\), or when show_chart is not offered/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /pie charts/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /Not for charts of numbers/);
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
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /rebuild the WHOLE workbook \(every sheet, every row\)/, 'an uploaded workbook is never rebuilt');
});

test('an uploaded workbook opens in the file panel, a chart in it is add_chart; the analysis copy opens beside the chat once it is built in', () => {
    const at = DEFAULT_SYSTEM_PROMPT.indexOf('An UPLOADED workbook');
    assert.ok(at > 0, 'the sentence is there');
    const sentence = DEFAULT_SYSTEM_PROMPT.slice(at, DEFAULT_SYSTEM_PROMPT.indexOf('A NEW tab', at));
    assert.match(sentence, /opens in the file panel and is changed with office_edit/);
    assert.match(sentence, /a chart in it is office_edit add_chart/);
    assert.match(sentence, /once you add a tab or charts to it, it opens beside the chat by itself/);
    assert.doesNotMatch(sentence, /never opens by itself|only when they ask for that copy/, 'the copy is shown once it holds a result');
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /side panel/i, 'the stable prompt does not say an upload is imported into a side panel');
    assert.ok(sentence.length < 450, `the sentence is ${sentence.length} characters`);
});

test('two uploaded files for one dashboard: read both and build one new workbook; never "cannot be validated" when the data is there', () => {
    const at = DEFAULT_SYSTEM_PROMPT.indexOf('Two or more uploaded files');
    assert.ok(at > 0, 'the line is there');
    const line = DEFAULT_SYSTEM_PROMPT.slice(at, DEFAULT_SYSTEM_PROMPT.indexOf('\n', at));
    assert.match(line, /read both/);
    assert.match(line, /ONE new workbook with create_spreadsheet/);
    assert.match(line, /combined data/);
    assert.match(line, /charts/);
    assert.match(line, /never answer that it cannot be done or validated when the data is there/i);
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

test('the searches of a question go out in one search call, and read_url only where the passages fall short', () => {
    // Each model round is a full call on a growing prompt; the queries of one call run at the same time.
    assert.match(DEFAULT_SYSTEM_PROMPT, /Put all the searches of a question in ONE agent_search call: the first in "query", the others in "queries"/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /put two or three with different words \(the subject plus the month and year, in the language of the place it is about\) in that ONE agent_search call through "queries"; a question with two parts gets a query for each part in the same call/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /issue them together in ONE turn as parallel tool calls/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /search again only when something essential is still missing/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /Never open the browser tool to look something up or to read an article/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /Search in the language of the question for local subjects/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /Web results already contain the matching passages of the top pages: call read_url only for a result whose passage is cut off or too thin, and pass find/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /Read the best results with read_url when the search text is too thin/);
});

test('an answer from web sources uses what the sources give: the answer first, then names, figures and dates as the source states them', () => {
    assert.match(DEFAULT_SYSTEM_PROMPT, /\*\*Answers from web sources\*\*: Use what the sources give\. Start with the direct answer, then the details: names, figures, dates\./);
    assert.match(DEFAULT_SYSTEM_PROMPT, /For "best X" or a recommendation give five to eight options, each with what makes it stand out\./);
    assert.match(DEFAULT_SYSTEM_PROMPT, /Show a comparison as a table or a card\./);
    assert.match(DEFAULT_SYSTEM_PROMPT, /Give figures, prices and dates exactly as the source states them; when sources differ, say so and name the source\./);
    assert.match(DEFAULT_SYSTEM_PROMPT, /- Be concise\./, 'the style rule stays');
});

test('the news rule asks for the source and date of each fact, not for a form: a card may carry them', () => {
    assert.match(DEFAULT_SYSTEM_PROMPT, /the facts a named source supports, each with that source and its date \(a link in your text, or the link of its item on a card\)/);
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /each with that source as a link and with its date/);
});

test('a news answer gives substance: the key facts per story and an overview, nothing beyond the sources', () => {
    assert.match(DEFAULT_SYSTEM_PROMPT, /Give substance, not headlines: per story or finding its key facts \(who, what, figures, why it matters\) in two to four sentences, and an overview of what they add up to; nothing the sources do not say\./);
});

test('one route for charts and dashboards in every text the model reads: a chart in a workbook is office_edit add_chart, a dashboard of files a new workbook', () => {
    const { SPREADSHEET_TOOLS } = require('../../../integrations/spreadsheetTools');
    const { madeDocumentsNote } = require('../../../core/documents/madeDocumentsPrompt.mts');
    const { familyLines } = require('../../../core/integrations/toolHintFamilies');
    const { EXCEL_ROUTE_RULE } = require('../../../integrations/officeWorkbookRoute.mts');
    const { importNote } = require('../../../routes/ai/directChat/spreadsheetImportIntake');
    const description = SPREADSHEET_TOOLS[0].function.description;
    const builtLine = madeDocumentsNote([{ id: 'w1', name: 'Q3 sales', kind: 'spreadsheet', tool: 'create_spreadsheet' }]);
    const [hint] = familyLines([{ function: { name: 'create_spreadsheet' } }]);
    const copyNote = importNote({ documentId: 'c1', name: 'Omzet', tabs: [{ name: 'Data' }], truncated: [], skippedSheets: [], unsupportedFunctions: [] }, 'Omzet.xlsx', false);
    const texts = { prompt: DEFAULT_SYSTEM_PROMPT, description, builtLine, hint, rule: EXCEL_ROUTE_RULE, copyNote };
    for (const [where, text] of Object.entries(texts)) {
        assert.match(text, /add_chart/, `${where}: a chart in a workbook is office_edit add_chart`);
        assert.doesNotMatch(text, /only a new chart|office_edit cannot make|which office_edit cannot/, `${where}: no rebuild under the same name for a chart`);
        assert.doesNotMatch(text, /analysis copy in Documents|not shown in the chat|never opens by itself/, `${where}: the analysis copy is shown once it is built in`);
    }
    for (const [where, text] of Object.entries({ prompt: DEFAULT_SYSTEM_PROMPT, description, hint, rule: EXCEL_ROUTE_RULE })) {
        assert.match(text, /create_spreadsheet|this call/, `${where}: a dashboard over several files is a new workbook`);
    }
    assert.match(description, /A workbook the person attached is changed with office_edit, never rebuilt/);
    assert.match(copyNote, /opens beside the chat/);
});

test('a picture in a designed document is an asset ref, never data: bytes, as the document tools say', () => {
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /or a `data:` URL for a logo/);
    assert.match(DEFAULT_SYSTEM_PROMPT, /A picture is an asset ref \(`<img src="asset:img_…">`[^)]*\), never image bytes in a `data:` URL/);
});

/** The one-line paragraph of the prompt that starts with `heading`. */
const paragraphOf = (/** @type {string} */ heading) => {
    const at = DEFAULT_SYSTEM_PROMPT.indexOf(heading);
    return at < 0 ? '' : DEFAULT_SYSTEM_PROMPT.slice(at, DEFAULT_SYSTEM_PROMPT.indexOf('\n', at));
};

test('news when little has been reported yet today: say so in one sentence, then the latest developments of the past days with their dates', () => {
    assert.match(paragraphOf('**Current events and news**'), /When little has been reported yet today, say so in one sentence and then give the latest developments of the past days, each with its date; never stop at "nothing confirmed yet"\./);
});

test('several pages are read in one round, and with a card the text comes first', () => {
    assert.match(paragraphOf('**Web Search**'), /When several pages are needed, read them in ONE round: several read_url calls in the same message; they run at the same time\./);
    assert.match(paragraphOf('**Answers from web sources**'), /With a card, write the text of the answer first and call the card tool in the same message: the card is shown under the text\./);
    // Whether a card ends the turn follows a switch, so that sentence rides with the card rules (core/conversation/surfaceGuidance.mts).
    assert.doesNotMatch(DEFAULT_SYSTEM_PROMPT, /ends your turn/);
    const { READ_URL_TOOLS } = require('../../../integrations/readUrlTools');
    assert.match(READ_URL_TOOLS[0].function.description, /Several pages: call read_url for each of them in the same message; they are read at the same time\./);
});
