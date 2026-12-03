// @typecheck
/**
 * Every refusal that steers the model, end to end on the server side: the real guard behind each tool gives its
 * result, the history row keeps what core/tools/toolOutcome.mts storedOutcome keeps of it (the start of the text and
 * `steered: <kind>`), and both go into steeredRefusals.lockstep.golden.json. The chat's half
 * (agent-hub components/chat/MessageItem/steeredStep.lockstep.test.ts) reads that file and turns each result, live
 * and from the stored row, into the calm line of its kind.
 *
 *   own_file            a builder whose content is the person's uploaded Word file; create_document based on it
 *   existing_document   a second create_document from the same PDF
 *   selection           an edit outside the selection: plain, with outsideSelection the message does not back, and
 *                       without the flag while the message asks for more
 *   picture             replace_picture on a picture nobody selected or asked to replace
 *
 * Update the golden: UPDATE_GOLDEN=1 node --test integrations/steeredRefusals.lockstep.test.js
 * Run: cd server && node --test integrations/steeredRefusals.lockstep.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../testUtils/ooxmlFixtures');
const { officeKit } = require('../testUtils/officeToolKit');
const { layoutDeck } = require('../testUtils/ooxmlPptxFixtures');
const { quotePdf } = require('../testUtils/pagePictureFixtures.mts');
const { createDocumentGuard } = require('./builtFileGuard.mts');
const { executeOfficeFile } = require('./documentFileFamilies.mts');
const { storedOutcome, STEER_KINDS } = require('../core/tools/toolOutcome.mts');

const GOLDEN = path.join(__dirname, 'steeredRefusals.lockstep.golden.json');
const DECK = { name: 'Plan.pptx' };

/** An uploaded memo as it was read: a handful of facts (dates, amounts, a code). */
const MEMO = ['Memo projectoverleg', 'Datum: 2 december 2026', 'Budget fase 1: € 12.400,00', 'Budget fase 2: € 8.950,00', 'Projectcode PRJ-2207', 'Oplevering: 30 januari 2027'].join('\n');

/** @param {string[] | null} items @param {string} message */
async function deckTurn(items, message) {
    const kit = officeKit();
    const turn = kit.turn([{ role: 'user', attachments: [kit.upload(DECK.name, await layoutDeck())] }]);
    if (items) turn.officeFiles.selection = () => ({ name: DECK.name, version: 1, items, roles: {} });
    turn.officeFiles.message = () => message;
    return { kit, turn };
}

/** @param {string} kind @param {string} tool @param {any} result */
const caseOf = (kind, tool, result) => ({ kind, tool, result, row: { name: tool, args: {}, status: 'done', ...storedOutcome(result) } });

async function refusals() {
    const kit = officeKit();
    const memo = { ...kit.upload('Memo.docx', await F.richDocx()), extractedText: MEMO };
    const turn = kit.turn([{ role: 'user', content: 'Maak dit memo netjes', attachments: [memo] }]);
    const rebuilt = await executeOfficeFile('create_word_document', { title: 'Memo', markdown: `# Memo\n\n${MEMO.split('\n').join('\n\n')}` }, /** @type {any} */ (turn));
    const none = { made: () => [], basedOnName: async () => null };
    const basedOnWord = await createDocumentGuard({ name: 'Memo', docType: 'report', basedOn: { name: 'Memo.docx' } }, turn, none);

    const quote = kit.upload('Offerte.pdf', (await quotePdf()).bytes);
    const quoteTurn = kit.turn([{ role: 'user', attachments: [quote] }]);
    const made = { made: () => [{ id: 'doc-1', name: 'Offerte', tool: 'create_document' }], basedOnName: async () => 'Offerte.pdf' };
    const second = await createDocumentGuard({ name: 'Offerte', docType: 'quote', basedOn: { name: 'Offerte.pdf' } }, quoteTurn, made);

    const bold = [{ op: 'format_text', refs: ['s3/2'], bold: true }];
    const plain = await deckTurn(['s2/2'], 'deze titel vet');
    const notBacked = await deckTurn(['s2/2'], 'maak het mooier');
    const asksMore = await deckTurn(['s2/2'], 'maak de hele presentatie mooier');
    const picture = await deckTurn(null, 'zet dit logo als achtergrond');
    return [
        caseOf('own_file', 'create_word_document', rebuilt),
        caseOf('own_file', 'create_document', basedOnWord),
        caseOf('existing_document', 'create_document', second),
        caseOf('selection', 'office_edit', await plain.kit.edit(plain.turn, { file: DECK, operations: bold })),
        caseOf('selection', 'office_edit', await notBacked.kit.edit(notBacked.turn, { file: DECK, outsideSelection: true, operations: bold })),
        caseOf('selection', 'office_edit', await asksMore.kit.edit(asksMore.turn, { file: DECK, operations: bold })),
        caseOf('picture', 'office_edit', await picture.kit.edit(picture.turn, { file: DECK, operations: [{ op: 'replace_picture', refs: ['s2/7'], image: 'logo.png' }] })),
    ];
}

test('each guard refusal carries its steer kind, and the stored row keeps the kind instead of a failure', async () => {
    const cases = await refusals();
    for (const c of cases) {
        assert.equal(c.result.steer, c.kind, `${c.tool}: ${JSON.stringify(c.result).slice(0, 160)}`);
        assert.equal(c.row.steered, c.kind);
        assert.equal(/** @type {any} */ (c.row).failed, undefined);
    }
    const covered = new Set(cases.map((c) => c.kind));
    assert.deepEqual(STEER_KINDS.filter((k) => !covered.has(k)), ['cap'], 'every kind a guard gives is here (cap: no guard gives it now)');
    const text = `${JSON.stringify(cases, null, 1)}\n`;
    if (process.env.UPDATE_GOLDEN === '1') fs.writeFileSync(GOLDEN, text);
    assert.deepEqual(cases, JSON.parse(fs.readFileSync(GOLDEN, 'utf8')), 'the chat reads this file: UPDATE_GOLDEN=1 rewrites it');
});
