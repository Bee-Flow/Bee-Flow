// @typecheck
/**
 * One ref grammar (./opRefs.mts): every operation argument that names a paragraph, shape, slide, table, cell or
 * sheet takes the ref exactly as the selection block prints it. Each case takes the ref from the real selection
 * job's block and feeds it to that argument through office_edit and the real engine; the edit must go through.
 * A Word paragraph selected, "set it to today": set_paragraph_text {paragraphId: "p:p1@<hash>"} was refused as
 * "There is no paragraph p:p1@<hash>" while every view prints that form.
 *
 * Run: cd server && node --test core/documents/ooxml/opRefs.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { officeKit } = require('../../../testUtils/officeToolKit');
const { layoutDeck } = require('../../../testUtils/ooxmlPptxFixtures');
const { runOoxmlJobInProcess } = require('./worker.mts');
const { normaliseOpRefs } = require('./opRefs.mts');

/** A letter without paragraph ids of its own (the engine names them "p1@<hash>"), with one table. */
async function letter() {
    const d = require('docx');
    const cell = (/** @type {string} */ text) => new d.TableCell({ children: [new d.Paragraph(text)] });
    const table = new d.Table({ rows: [['Post', 'Bedrag'], ['Werk', '120']].map((r) => new d.TableRow({ children: r.map(cell) })) });
    return Buffer.from(await d.Packer.toBuffer(new d.Document({ sections: [{ children: [new d.Paragraph('Datum: 2026-12-02'), new d.Paragraph('Tekst.'), table] }] })));
}

async function bookings() {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Q3');
    ws.addRow(['Datum', 'Klant', 'Omschrijving', 'Bedrag']);
    for (let i = 1; i <= 6; i += 1) ws.addRow([`2026-07-0${i}`, `Klant ${i}`, `Post ${i}`, 100 + i]);
    return Buffer.from(await wb.xlsx.writeBuffer());
}

const FILES = {
    docx: { name: 'Brief.docx', make: letter, job: 'docx.selection' },
    pptx: { name: 'Dias.pptx', make: layoutDeck, job: 'pptx.selection' },
    xlsx: { name: 'Overzicht.xlsx', make: bookings, job: 'xlsx.selection' },
};

/** The refs the selection block prints for `asked`, in its own spelling. */
async function printed(/** @type {Buffer} */ bytes, /** @type {string} */ job, /** @type {string[]} */ asked) {
    const { result } = /** @type {any} */ (await runOoxmlJobInProcess({ handler: job, buffer: bytes, args: { refs: asked, file: 'x v1' } }));
    return /** @type {string[]} */ (result.known).map((ref) => {
        const bang = ref.indexOf('!');
        const forms = [ref, ref.endsWith('/bg') ? ref.slice(0, -3) : '', bang > 0 && job === 'xlsx.selection' ? `'${ref.slice(0, bang)}'${ref.slice(bang)}` : ''];
        const form = forms.find((f) => f && result.text.split('\n').some((/** @type {string} */ line) => line.split(' ').includes(f)));
        assert.ok(form, `the block prints ${ref}: ${result.text}`);
        return /** @type {string} */ (form);
    });
}

/** @type {Array<[keyof typeof FILES, string[], (refs: string[]) => Record<string, unknown>]>} */
const CASES = [
    ['docx', ['p:p1'], ([p]) => ({ op: 'set_paragraph_text', paragraphId: p, text: 'Datum: 2026-12-03' })],
    ['docx', ['p:p1'], ([p]) => ({ op: 'insert_paragraph_after', paragraphId: p, text: 'Nieuw.' })],
    ['docx', ['p:p2'], ([p]) => ({ op: 'delete_paragraph', paragraphId: p })],
    ['docx', ['p:p1'], ([p]) => ({ op: 'format_runs', refs: [p], bold: true })],
    ['docx', ['t1!B2'], ([c]) => ({ op: 'set_table_cell', table: c, text: '130' })],
    ['docx', ['t1!B2'], ([c]) => ({ op: 'add_table_row', table: c.slice(0, c.indexOf('!')), cells: ['Extra', '5'] })],
    ['pptx', ['s1/2'], ([s]) => ({ op: 'set_shape_text', shape: s, paragraphs: ['Kort'] })],
    ['pptx', ['s1/2'], ([s]) => ({ op: 'set_shape_text', slide: 1, shape: s, paragraphs: ['Kort'] })],
    ['pptx', ['s1/2'], ([s]) => ({ op: 'set_shape_text', refs: [s], paragraphs: ['Kort'] })],
    ['pptx', ['s1/2'], ([s]) => ({ op: 'format_text', refs: [s], bold: true })],
    ['pptx', ['s1/2'], ([s]) => ({ op: 'format_text', target: { refs: [s] }, italic: true })],
    ['pptx', ['s2/bg'], ([s]) => ({ op: 'add_shape', slides: s, kind: 'textbox', box: { x: 5, y: 80, w: 30, h: 10 }, text: 'Bron' })],
    ['pptx', ['s2/bg'], ([s]) => ({ op: 'set_background', slides: s, fill: '#FFFFFF' })],
    ['xlsx', ['Q3!A1:D1'], ([r]) => ({ op: 'format_range', range: r, bold: true })],
    ['xlsx', ['Q3!A1:D1'], ([r]) => ({ op: 'format_range', sheet: r, bold: true })],
    ['xlsx', ['Q3!C1:C7'], ([r]) => ({ op: 'set_column_width', columns: r, width: 20 })],
    ['xlsx', ['Q3!C1:C7'], ([r]) => ({ op: 'set_column_width', sheet: r, width: 20 })],
    ['xlsx', ['Q3!B1:C7'], ([r]) => ({ op: 'autofit_columns', columns: r })],
    ['xlsx', ['Q3!A1:D1'], ([r]) => ({ op: 'set_row_height', rows: r, height: 30 })],
    ['xlsx', ['Q3!B2'], ([r]) => ({ op: 'set_cells', cells: { [r]: 'Nieuwe klant' } })],
    ['xlsx', ['Q3!B1:D7'], ([r]) => ({ op: 'add_chart', type: 'column', dataRange: r })],
    ['xlsx', ['Q3!B1:D7'], ([r]) => ({ op: 'add_chart', type: 'column', sheet: r })],
];

for (const [family, asked, make] of CASES) {
    test(`${family}: ${JSON.stringify(make(['<ref>']))} takes the ref the selection block prints`, async () => {
        const spec = FILES[family];
        const bytes = await spec.make();
        const kit = officeKit();
        const turn = kit.turn([{ role: 'user', attachments: [kit.upload(spec.name, bytes)] }]);
        const hash = family === 'docx' ? `@${String((/** @type {any} */ (await kit.inspect(turn, { view: 'outline' }))).blocks[0].id).split('@')[1]}` : '';
        const refs = await printed(bytes, spec.job, asked.map((r) => (r.startsWith('p:') ? `${r}${hash}` : r)));
        const out = /** @type {any} */ (await kit.edit(turn, { operations: [make(refs)] }));
        assert.equal(out.error, undefined, out.error);
        assert.equal(out.version, 2);
    });
}

test('a ref the engine still cannot place is refused with the accepted form named', async () => {
    const kit = officeKit();
    const turn = kit.turn([{ role: 'user', attachments: [kit.upload('Dias.pptx', await layoutDeck())] }]);
    const other = /** @type {any} */ (await kit.edit(turn, { operations: [{ op: 'set_shape_text', slide: 2, shape: 's1/2', paragraphs: ['x'] }] }));
    assert.match(other.error, /A ref such as "s2\/7" names slide 2 shape 7; "shape" takes that ref, the id \("7"\) or the name\./);
    const docKit = officeKit();
    const docTurn = docKit.turn([{ role: 'user', attachments: [docKit.upload('Brief.docx', await letter())] }]);
    const odd = /** @type {any} */ (await docKit.edit(docTurn, { operations: [{ op: 'set_paragraph_text', paragraphId: 'paragraph 1', text: 'x' }] }));
    assert.match(odd.error, /Paragraphs are named "p:<id>" \(or the bare id\)/);
});

test('the rewrite itself: a sheet from a ref only when the operation names none, other forms untouched', () => {
    assert.deepEqual(normaliseOpRefs('xlsx', [{ op: 'set_cells', sheet: 'Data', cells: { "'Q3'!B2": 1 } }]), [{ op: 'set_cells', sheet: 'Data', cells: { B2: 1 } }]);
    assert.deepEqual(normaliseOpRefs('xlsx', [{ op: 'set_cells', cells: { 'Q3!B2': 1, 'Data!C3': 2 } }]), [{ op: 'set_cells', cells: { 'Q3!B2': 1, 'Data!C3': 2 } }], 'two sheets: left for the engine to refuse');
    assert.deepEqual(normaliseOpRefs('xlsx', [{ op: 'set_column_width', sheet: 'Q3', columns: 'B:D', width: 9 }]), [{ op: 'set_column_width', sheet: 'Q3', columns: 'B:D', width: 9 }]);
    assert.deepEqual(normaliseOpRefs('pptx', [{ op: 'format_text', slides: 's2-s4,s6/bg', match: { role: 'title' } }]), [{ op: 'format_text', slides: '2-4,6', match: { role: 'title' } }]);
    assert.deepEqual(normaliseOpRefs('pptx', [{ op: 'set_shape_text', slide: 3, shape: 'Title 1', paragraphs: [] }]), [{ op: 'set_shape_text', slide: 3, shape: 'Title 1', paragraphs: [] }]);
    assert.deepEqual(normaliseOpRefs('docx', [{ op: 'apply_style', refs: ['p:1A2B0005'], style: 'Heading 2' }]), [{ op: 'apply_style', refs: ['p:1A2B0005'], style: 'Heading 2' }]);
    assert.deepEqual(normaliseOpRefs(null, [{ op: 'set_properties', title: 'x' }]), [{ op: 'set_properties', title: 'x' }]);
});
