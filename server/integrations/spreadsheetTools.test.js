// @typecheck
/**
 * create_spreadsheet — the chat's .xlsx tool. Pinned here: a real workbook
 * comes out (parsed back: sheets, numbers as numbers, formulas), it lands
 * under the caller's own storage prefix, the chat card and link, the
 * Nextcloud destination with its fallback, and the refusals.
 *
 * DB-free: storage and Nextcloud are stubbed; the builder is real.
 *
 * Run: node --test integrations/spreadsheetTools.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const JSZip = require('jszip');

const { installResolveStub } = require('../testUtils/stubRequire');

const uploads = [];
const storage = {
    available: true,
    isAvailable: () => storage.available,
    buildKey: (userId, category, filename) => `users/${userId}/${category}/${filename}`,
    buildProxyUrl: (key) => `/api/storage/file/${key.split('/').map(encodeURIComponent).join('/')}`,
    uploadFile: async (key, buffer, contentType) => { uploads.push({ key, buffer, contentType }); },
    uploadSealedFile: async (key, buffer, contentType) => { uploads.push({ key, buffer, contentType }); },
};

const ncPuts = [];
const nc = { connected: true, status: 201, throwOnPut: false };
const ncClient = {
    resolveAuth: async () => {
        if (!nc.connected) throw new Error('Nextcloud not connected.');
        return {
            mode: 'basic', baseUrl: 'https://cloud.example', uid: 'tom', authError: 'auth',
            fetch: async (url, opts = {}) => {
                if (opts.method === 'PUT' && nc.throwOnPut) throw new Error('getaddrinfo ENOTFOUND cloud.example');
                if (opts.method === 'PUT') ncPuts.push({ url, size: opts.body.length });
                return { ok: true, status: opts.method === 'PUT' ? nc.status : 201, headers: { get: (h) => (h === 'oc-fileid' ? '00000482ocabc' : null) }, text: async () => '' };
            },
        };
    },
    webdavRoot: (baseUrl, uid) => `${baseUrl}/remote.php/dav/files/${uid}`,
    REQUEST_TIMEOUT_MS: 30_000,
};

installResolveStub({
    '../stores/storageStore': storage,
    './nextcloudClient': ncClient,
    '../nextcloudClient': ncClient,
});

const { SPREADSHEET_TOOLS, isSpreadsheetTool, safeSpreadsheetFileName, buildSpreadsheetFile } = require('./spreadsheetTools');
// The builder is pure; storage and Nextcloud are the shared delivery's (officeFileDelivery.js).
const { buildAndDeliver, destinationPath } = require('./officeFileDelivery');
const executeSpreadsheetTool = (args, ctx) => buildAndDeliver('create_spreadsheet', args, ctx);
const nextcloudXlsxPath = (p, a) => destinationPath(p, 'xlsx', safeSpreadsheetFileName(a.fileName || a.title));

async function readBook(buffer) {
    const zip = await JSZip.loadAsync(buffer);
    const wb = await zip.file('xl/workbook.xml').async('string');
    const names = [...wb.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
    const sheets = [];
    for (let i = 1; zip.file(`xl/worksheets/sheet${i}.xml`); i++) sheets.push(await zip.file(`xl/worksheets/sheet${i}.xml`).async('string'));
    return { names, sheets };
}

const TWO_SHEETS = {
    title: 'Budget 2026',
    sheets: [
        { name: 'Q1', rows: [{ Post: 'Huur', Bedrag: 1200 }, { Post: 'Licenties', Bedrag: 349.5 }] },
        { name: 'Totaal', columns: ['Label', 'Waarde'], rows: [['Som', { formula: '=SUM(Q1!B2:B3)' }], ['Tekst', 'a < b & c'], ['Tekst met =', '=SUM(1,1)'], ['Plus', '+1+1'], ['Apenstaart', '@SUM(A1)'], ['Tab', '\t=1+1']] },
    ],
};

test('the tool description tells the model how to request a formula', () => {
    assert.match(SPREADSHEET_TOOLS[0].function.description, /\{"formula": "=SUM\(B2:B10\)"\}/);
});

test('the tool schema: title + sheets required, fileName and Nextcloud optional', () => {
    const fn = SPREADSHEET_TOOLS[0].function;
    assert.strictEqual(fn.name, 'create_spreadsheet');
    assert.deepStrictEqual(fn.parameters.required, ['title', 'sheets']);
    for (const k of ['title', 'sheets', 'fileName', 'nextcloudPath']) assert.ok(fn.parameters.properties[k], k);
    assert.strictEqual(isSpreadsheetTool('create_spreadsheet'), true);
    assert.strictEqual(isSpreadsheetTool('nextcloud_create_spreadsheet'), false);
});

test('a real two-sheet .xlsx, numbers as numbers, formula as formula, under the user prefix', async () => {
    uploads.length = 0;
    const res = await executeSpreadsheetTool(TWO_SHEETS, { userId: 'u1' });
    assert.strictEqual(res.success, true, JSON.stringify(res));
    assert.strictEqual(res.filename, 'Budget-2026.xlsx');
    assert.strictEqual(res.sheets, 2);
    assert.match(res.downloadUrl, /^\/api\/storage\/file\/users\/u1\/documents\/\d+_[0-9a-f]{6}_Budget-2026\.xlsx$/);
    assert.strictEqual(uploads.length, 1);
    assert.ok(uploads[0].key.startsWith('users/u1/documents/'));
    assert.strictEqual(uploads[0].buffer.subarray(0, 2).toString('latin1'), 'PK');

    const { names, sheets } = await readBook(uploads[0].buffer);
    assert.deepStrictEqual(names, ['Q1', 'Totaal']);
    // the header row is bold (style 3), the data cells plain
    assert.match(sheets[0], /<c r="A1" s="3" t="inlineStr"><is><t[^>]*>Post<\/t>/);
    assert.match(sheets[0], /<c r="B2"><v>1200<\/v><\/c>/);
    assert.match(sheets[0], /<c r="B3"><v>349.5<\/v><\/c>/);
    assert.match(sheets[1], /<c r="B2"><f>SUM\(Q1!B2:B3\)<\/f><\/c>/);
    assert.match(sheets[1], /a &lt; b &amp; c/);
    // Text that merely starts like a formula stays text.
    assert.match(sheets[1], /<c r="B4" t="inlineStr"><is><t[^>]*>=SUM\(1,1\)<\/t>/);
    assert.match(sheets[1], /<c r="B5" t="inlineStr"><is><t[^>]*>\+1\+1<\/t>/);
    assert.match(sheets[1], /<c r="B6" t="inlineStr"><is><t[^>]*>@SUM\(A1\)<\/t>/);
    assert.match(sheets[1], /<c r="B7" t="inlineStr"><is><t[^>]*>\t=1\+1<\/t>/);
    assert.strictEqual((sheets[1].match(/<f>/g) || []).length, 1, 'one formula, the marked one');

    assert.deepStrictEqual(res.file, {
        kind: 'spreadsheet', name: 'Budget-2026.xlsx', mimeType: uploads[0].contentType, size: res.size, url: res.downloadUrl, source: 'create_spreadsheet',
    });
    assert.ok(res.message.includes(`[Budget-2026.xlsx](${res.downloadUrl})`));
});

test('plain decimal strings become numbers; a leading zero, a header or a word stays text', async () => {
    const built = await buildSpreadsheetFile({ title: 't', sheets: [{ rows: [{ '2026': '1200', Rate: '-3.5', Postcode: '0612', Code: '1e5' }] }] });
    const [sheet] = (await readBook(built.buffer)).sheets;
    assert.match(sheet, /<c r="A1" s="3" t="inlineStr"><is><t[^>]*>2026<\/t>/);
    assert.match(sheet, /<c r="A2"><v>1200<\/v><\/c>/);
    assert.match(sheet, /<c r="B2"><v>-3.5<\/v><\/c>/);
    assert.match(sheet, /<c r="C2" t="inlineStr"><is><t[^>]*>0612<\/t>/);
    assert.match(sheet, /<c r="D2" t="inlineStr"><is><t[^>]*>1e5<\/t>/);
});

test('sheet names are sanitised and made unique', async () => {
    const built = await buildSpreadsheetFile({ title: 't', sheets: [{ name: 'A/B', rows: [[1]] }, { name: 'a b', rows: [[2]] }, { rows: [[3]] }] });
    assert.deepStrictEqual((await readBook(built.buffer)).names, ['A B', 'a b_2', 'Sheet3']);
});

test('validation errors the model can fix', async () => {
    const ctx = { userId: 'u1' };
    for (const args of [
        { title: 't' },
        { title: 't', sheets: [] },
        { title: 't', sheets: [{ name: 'x', rows: [] }] },
        { title: 't', sheets: [{ rows: ['text'] }] },
        { title: 't', sheets: Array.from({ length: 21 }, () => ({ rows: [[1]] })) },
        { title: 't', sheets: [{ rows: Array.from({ length: 501 }, () => Array(101).fill(1)) }] },
    ]) {
        const res = await executeSpreadsheetTool(args, ctx);
        assert.ok(res.error, JSON.stringify(args).slice(0, 80));
        assert.ok(!res.success);
    }
    assert.ok((await executeSpreadsheetTool(TWO_SHEETS, {})).error, 'no user');
});

test('file names are ASCII-safe and end in .xlsx', () => {
    assert.strictEqual(safeSpreadsheetFileName('Café résumé.xlsx'), 'Cafe-resume.xlsx');
    assert.strictEqual(safeSpreadsheetFileName('../../etc/passwd'), 'etc-passwd.xlsx');
    assert.strictEqual(safeSpreadsheetFileName('???'), 'spreadsheet.xlsx');
    assert.ok(safeSpreadsheetFileName('x'.repeat(300)).length <= 85);
});

test('nextcloudPath: a folder gets the file name, an .xlsx path is the file, non-strings are ignored', () => {
    assert.strictEqual(nextcloudXlsxPath('/Documents/', { title: 'Budget 2026' }), '/Documents/Budget-2026.xlsx');
    assert.strictEqual(nextcloudXlsxPath('/Documents', { fileName: 'x.xlsx', title: 'y' }), '/Documents/x.xlsx');
    assert.strictEqual(nextcloudXlsxPath('/D/mine.XLSX', {}), '/D/mine.XLSX');
    assert.strictEqual(nextcloudXlsxPath(true, { title: 'a' }), '');
    assert.strictEqual(nextcloudXlsxPath('  ', { title: 'a' }), '');
});

test('with nextcloudPath the workbook goes to Nextcloud, not storage', async () => {
    uploads.length = 0; ncPuts.length = 0;
    nc.connected = true; nc.throwOnPut = false; nc.status = 201;
    const res = await executeSpreadsheetTool(TWO_SHEETS, { userId: 'u1', nextcloudPath: '/Documents/budget.xlsx' });
    assert.strictEqual(uploads.length, 0);
    assert.strictEqual(ncPuts.length, 1);
    assert.match(ncPuts[0].url, /\/remote\.php\/dav\/files\/tom\/Documents\/budget\.xlsx$/);
    assert.strictEqual(res.filename, 'budget.xlsx');
    assert.strictEqual(res.file.kind, 'spreadsheet');
    assert.strictEqual(res.webUrl, 'https://cloud.example/f/482');
});

test('a Nextcloud that fails, or a refused scope, still gives a storage link', async () => {
    uploads.length = 0;
    nc.connected = true; nc.throwOnPut = true;
    const down = await executeSpreadsheetTool(TWO_SHEETS, { userId: 'u1', nextcloudPath: '/D/b.xlsx' });
    assert.strictEqual(down.success, true);
    assert.ok(down.nextcloud.error);
    assert.match(down.message, /could NOT be saved to Nextcloud/);
    nc.throwOnPut = false;
    const denied = await executeSpreadsheetTool(TWO_SHEETS, { userId: 'u1', nextcloudPath: '/D/b.xlsx', nextcloudError: 'not allowed' });
    assert.strictEqual(denied.nextcloud.error, 'not allowed');
    assert.strictEqual(uploads.length, 2);
});

test('storage unavailable is an error, with and without a Nextcloud failure', async () => {
    storage.available = false;
    try {
        const a = await executeSpreadsheetTool(TWO_SHEETS, { userId: 'u1' });
        assert.match(a.error, /File storage is not available/);
        const b = await executeSpreadsheetTool(TWO_SHEETS, { userId: 'u1', nextcloudError: 'denied' });
        assert.match(b.error, /denied/);
    } finally {
        storage.available = true;
    }
});

// The report's case: a timesheet for 5 people over 4 weeks with formulas, a currency format, a rule that colours a
// total under 100 hours red, and (the follow-up) a second sheet with a chart of revenue per person, in ONE call.
const PEOPLE = ['Anna', 'Bram', 'Cees', 'Dirk', 'Eva'];
const TIMESHEET = {
    title: 'Urenregistratie',
    sheets: [
        {
            name: 'Uren',
            columns: ['Medewerker', 'Week 1', 'Week 2', 'Week 3', 'Week 4', 'Totaal uren', 'Uurtarief', 'Omzet', 'Start'],
            rows: PEOPLE.map((p, i) => [p, 20 + i * 4, 22, 25, 24, { formula: `=SUM(B${i + 2}:E${i + 2})` }, 45, { formula: `=F${i + 2}*G${i + 2}` }, '2026-11-02']),
            formats: [{ range: 'G:H', type: 'currency' }, { range: 'B:F', type: 'integer' }, { range: 'I', type: 'date' }],
            conditionalFormats: [{ range: 'F2:F6', when: 'lessThan', value: 100, fill: 'red' }],
        },
        { name: 'Grafiek', charts: [{ type: 'bar', title: 'Omzet per medewerker', dataRange: 'Uren!H2:H6', categoriesRange: 'Uren!A2:A6' }] },
    ],
};

async function partsOf(buffer) {
    const zip = await JSZip.loadAsync(buffer);
    const read = async (p) => (zip.file(p) ? zip.file(p).async('string') : null);
    return { zip, read };
}

test('T16: one call builds the formatted timesheet and a chart sheet that reads it', async () => {
    uploads.length = 0;
    const res = await executeSpreadsheetTool(TIMESHEET, { userId: 'u1' });
    assert.strictEqual(res.success, true, JSON.stringify(res));
    const { read } = await partsOf(uploads[0].buffer);

    // the styles part: the euro format as a real numFmt, the header style, the red rule's dxf
    const styles = await read('xl/styles.xml');
    assert.ok(styles, 'xl/styles.xml is written');
    assert.match(styles, /<numFmt numFmtId="164" formatCode="&quot;€ &quot;#,##0\.00"\/>/);
    assert.match(styles, /<dxfs count="1"><dxf><font><color rgb="FF9C0006"\/><\/font><fill><patternFill><bgColor rgb="FFFFC7CE"\/><\/patternFill><\/fill><\/dxf><\/dxfs>/);
    const xfs = [...styles.match(/<cellXfs count="\d+">(.*)<\/cellXfs>/)[1].matchAll(/<xf [^>]*\/>/g)].map((m) => m[0]);
    const xfOf = (s) => xfs[Number(s)];

    // the cells: each carries the style of its column
    const sheet = await read('xl/worksheets/sheet1.xml');
    const styleOf = (ref) => sheet.match(new RegExp(`<c r="${ref}"(?: s="(\\d+)")?`))[1];
    assert.match(xfOf(styleOf('A1')), /fontId="1"/, 'a bold header');
    assert.match(xfOf(styleOf('G2')), /numFmtId="164"/, 'the hourly rate in euros');
    assert.match(xfOf(styleOf('H6')), /numFmtId="164"/, 'the revenue formula in euros');
    assert.match(xfOf(styleOf('F2')), /numFmtId="3"/, 'hours as whole numbers');
    assert.match(xfOf(styleOf('I2')), /numFmtId="14"/, 'a date');
    assert.strictEqual(styleOf('A2'), undefined, 'a name stays plain');
    assert.match(sheet, /<c r="I2" s="\d+"><v>46328<\/v><\/c>/, 'the ISO date as a date serial');
    assert.match(sheet, /<c r="H2" s="\d+"><f>F2\*G2<\/f><\/c>/);
    assert.match(sheet, /<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"\/>/);
    assert.match(sheet, /<cols>(<col min="\d+" max="\d+" width="\d+" customWidth="1"\/>){9}<\/cols>/);
    assert.match(sheet, /<conditionalFormatting sqref="F2:F6"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>100<\/formula><\/cfRule><\/conditionalFormatting><\/worksheet>$/);

    // the chart sheet: a drawing with a bar chart whose series read the first sheet
    const chartSheet = await read('xl/worksheets/sheet2.xml');
    assert.match(chartSheet, /<sheetData><\/sheetData><drawing r:id="rId1"\/><\/worksheet>$/);
    assert.match(await read('xl/worksheets/_rels/sheet2.xml.rels'), /Target="\.\.\/drawings\/drawing1\.xml"/);
    assert.strictEqual(await read('xl/worksheets/_rels/sheet1.xml.rels'), null);
    const chart = await read('xl/charts/chart1.xml');
    assert.match(chart, /<c:barChart><c:barDir val="col"\/>/);
    assert.match(chart, /<c:cat><c:strRef><c:f>&apos;Uren&apos;!\$A\$2:\$A\$6<\/c:f>/);
    assert.match(chart, /<c:val><c:numRef><c:f>&apos;Uren&apos;!\$H\$2:\$H\$6<\/c:f>/);
    assert.match(chart, /<c:pt idx="0"><c:v>4095<\/c:v><\/c:pt>/, 'the computed revenue as the cached value');
    assert.match(chart, /<c:valAx>.*<c:numFmt formatCode="&quot;€ &quot;#,##0" sourceLinked="0"\/>/, 'the axis in euros, like the cells');

    // the package: every part declared, the styles related
    const types = await read('[Content_Types].xml');
    for (const part of ['/xl/styles.xml', '/xl/worksheets/sheet2.xml', '/xl/charts/chart1.xml', '/xl/drawings/drawing1.xml']) assert.ok(types.includes(`PartName="${part}"`), part);
    assert.match(await read('xl/_rels/workbook.xml.rels'), /Id="rId3" Type="[^"]*\/styles" Target="styles\.xml"/);
    assert.match(await read('xl/drawings/_rels/drawing1.xml.rels'), /Target="\.\.\/charts\/chart1\.xml"/);
});

test('T16: the file reads back in another spreadsheet library with its formats, rule, frozen header and sheets', async () => {
    const ExcelJS = require('exceljs');
    const built = await buildSpreadsheetFile(TIMESHEET);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(/** @type {any} */ (built.buffer));
    assert.deepStrictEqual(wb.worksheets.map((w) => w.name), ['Uren', 'Grafiek']);
    // conditionalFormattings is read back but not in the library's types
    const ws = /** @type {any} */ (wb.getWorksheet('Uren'));
    assert.strictEqual(ws.getCell('G2').numFmt, '"€ "#,##0.00');
    assert.strictEqual(ws.getCell('H6').numFmt, '"€ "#,##0.00');
    assert.strictEqual(ws.getCell('A1').font.bold, true);
    assert.strictEqual(ws.views[0].state, 'frozen');
    assert.strictEqual(ws.conditionalFormattings.length, 1);
    const [cf] = ws.conditionalFormattings;
    assert.strictEqual(cf.ref, 'F2:F6');
    assert.deepStrictEqual([cf.rules[0].type, cf.rules[0].operator, cf.rules[0].formulae], ['cellIs', 'lessThan', ['100']]);
    assert.strictEqual(cf.rules[0].style.fill.bgColor.argb, 'FFFFC7CE');
});

test('T16: kept in Documents, the workbook imports with its formulas and dates; the chart-only sheet is no empty tab, its chart moves onto the data tab', async () => {
    const { makeSheetImport } = require('../core/documents/sheetImport');
    const built = await buildSpreadsheetFile(TIMESHEET);
    const tables = new Map();
    /** @type {any[]} */
    const updates = [];
    let n = 0;
    const out = await makeSheetImport({
        cells: {
            async createSheetTable({ name }) { n += 1; tables.set(`t${n}`, { name, cells: {} }); return { id: `t${n}` }; },
            async writeCells(owner, id, c) { Object.assign(tables.get(id).cells, c); return { cells: c }; },
            async dropSheetTable() {},
        },
        documents: {
            async createDocument(input) { return { id: 'doc1', versionId: 'v1', settings: {}, ...input }; },
            async updateDocument(id, ctx, upd) { updates.push(upd); return { id }; },
        },
    }).importWorkbook({ userId: 'u1', buffer: built.buffer, fileName: built.filename });
    assert.deepStrictEqual(out.tabs.map((t) => t.name), ['Uren']);
    assert.deepStrictEqual(out.emptySheets, []);
    assert.deepStrictEqual(out.convertedCharts, [{ sheet: 'Grafiek', tab: 'Uren' }]);
    const [chart] = updates[0].settings.sheet.charts;
    assert.deepStrictEqual([chart.type, chart.dataRange, chart.categoriesRange, chart.title], ['bar', 'H2:H6', 'A2:A6', 'Omzet per medewerker']);
    const cells = tables.get('t1').cells;
    assert.strictEqual(cells.F2, '=SUM(B2:E2)');
    assert.strictEqual(cells.G2, '45');
    assert.strictEqual(cells.I2, '2026-11-02');
});

test('the result says what the file holds, so the reply can only claim that', async () => {
    const res = await executeSpreadsheetTool(TIMESHEET, { userId: 'u1' });
    assert.match(res.message, /Number formats: Uren!G2:H6 currency EUR; Uren!B2:F6 integer; Uren!I2:I6 date\./);
    assert.match(res.message, /Conditional formatting: 1 rule\(s\): Uren!F2:F6 < 100 \(fill #FFC7CE, text #9C0006\)\./);
    assert.match(res.message, /Charts: bar chart "Omzet per medewerker" on sheet "Grafiek" reading Uren!H2:H6 \(labels Uren!A2:A6\)\./);
    assert.match(res.message, /sheets "Uren" \(6 rows x 9 columns, 10 formulas, bold frozen header row\), "Grafiek" \(no cells, 1 chart\(s\)\)/);
    assert.deepStrictEqual([res.sheets, res.formulas, res.numberFormats, res.conditionalRules, res.charts], [2, 10, 3, 1, 1]);
    const plain = await executeSpreadsheetTool({ title: 'p', sheets: [{ rows: [[1]] }] }, { userId: 'u1' });
    assert.match(plain.message, /Number formats: none\. Conditional formatting: none\. Charts: none\./);
});

test('formatting mistakes come back as errors the model can fix', async () => {
    const sheet = (extra) => ({ title: 't', sheets: [{ name: 'S', rows: [['a', 'b'], [1, 2]], ...extra }] });
    /** @type {[any, RegExp][]} */
    const cases = [
        [sheet({ formats: [{ range: 'B2-B4', type: 'currency' }] }), /not a range/],
        [sheet({ formats: [{ range: 'B', type: 'money' }] }), /type must be one of currency/],
        [sheet({ formats: [{ range: 'B', type: 'currency', currency: 'euro' }] }), /ISO code/],
        [sheet({ formats: [{ range: 'B', type: 'decimal', decimals: 9 }] }), /0 to 6/],
        [sheet({ conditionalFormats: [{ range: 'B', when: 'below', value: 1 }] }), /when must be one of/],
        [sheet({ conditionalFormats: [{ range: 'B', when: 'lessThan' }] }), /`value` must be a number/],
        [sheet({ conditionalFormats: [{ range: 'B', when: 'between', value: 1 }] }), /value2/],
        [sheet({ conditionalFormats: [{ range: 'B', when: 'formula' }] }), /formula/],
        [sheet({ conditionalFormats: [{ range: 'B', when: 'equal', value: 1, fill: 'rood' }] }), /colour name/],
        [sheet({ charts: [{ type: 'radar', dataRange: 'B2:B2' }] }), /type must be one of bar/],
        [sheet({ charts: [{ type: 'bar', dataRange: 'Nope!B2:B2' }] }), /"Nope", which is not in this workbook/],
        [sheet({ charts: [{ type: 'bar', dataRange: 'B2' + ':AB9' }] }), /columns A to Z/],
        [sheet({ charts: [{ type: 'scatter', dataRange: 'B2:B2' }] }), /scatter chart needs categoriesRange/],
        [{ title: 't', sheets: [{ name: 'Chart' }] }, /charts/],
    ];
    for (const [args, expected] of cases) {
        const built = await buildSpreadsheetFile(args);
        assert.match(String(built.error), expected, JSON.stringify(args).slice(0, 120));
    }
});

test('a chart on a data sheet sits beside the cells; a quoted sheet name and a chart without categories work', async () => {
    const built = await buildSpreadsheetFile({ title: 't', sheets: [
        { name: 'Q 1', rows: [['m', 'v'], ['a', 1], ['b', 2]], charts: [{ type: 'line', dataRange: "'q 1'!B2:B3" }] },
    ] });
    assert.ok(!built.error, built.error);
    const { read } = await partsOf(built.buffer);
    assert.match(await read('xl/drawings/drawing1.xml'), /<xdr:from><xdr:col>3<\/xdr:col><xdr:colOff>0<\/xdr:colOff><xdr:row>1<\/xdr:row>/);
    assert.match(await read('xl/charts/chart1.xml'), /<c:lineChart>.*&apos;Q 1&apos;!\$B\$2:\$B\$3/);
    assert.match(built.summary, /line chart on sheet "Q 1" reading 'Q 1'!B2:B3/);
});

test('no union types in the schema: every `type` is one word (providers that project tool schemas refuse lists)', () => {
    const walk = (node, path) => {
        if (!node || typeof node !== 'object') return;
        if ('type' in node && typeof node.type !== 'object') assert.strictEqual(typeof node.type, 'string', path);
        if (Array.isArray(node.type)) assert.fail(`${path}: a type list`);
        for (const [k, v] of Object.entries(node)) if (k !== 'enum' && k !== 'required') walk(v, `${path}.${k}`);
    };
    walk(SPREADSHEET_TOOLS[0].function.parameters, 'parameters');
    const item = SPREADSHEET_TOOLS[0].function.parameters.properties.sheets.items;
    assert.deepStrictEqual(Object.keys(item.properties), ['name', 'rows', 'columns', 'formats', 'conditionalFormats', 'charts']);
    assert.strictEqual(item.required, undefined, 'a chart sheet may leave out rows');
    assert.match(SPREADSHEET_TOOLS[0].function.description, /"formats": \[\{"range": "G", "type": "currency"\}\]/);
    assert.match(SPREADSHEET_TOOLS[0].function.description, /"dataRange": "Hours!G2:G6"/);
});
