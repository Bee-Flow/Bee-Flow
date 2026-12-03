// @typecheck strict
'use strict';
/**
 * PowerPoint packages written from plain XML, for the read side of layout and
 * formatting (pptx geometry, theme, background, layout facts, hit map). Every
 * part is spelled out here so a test controls exactly what is inherited from
 * where; nothing is binary except a 1x1 PNG.
 *
 *   deckPptx(spec)        a package from { size?, theme?, master, layouts, slides } (see below)
 *   layoutDeck()          the reference deck: a master with placeholders and a background
 *                         picture, two layouts, a slide inheriting its boxes, a group, a rotated
 *                         shape, a hidden slide and a slide with a full-bleed picture
 *   tenSlideDeck()        ten ordinary slides (title, body, picture), for size checks
 *   productDeck()         a deck made by the product's own builder (direct formatting only)
 *
 * Shape builders return XML strings: sp({ id, name, ph, box, rot, text, runs, fill, fit }),
 * pic({ id, name, rId, box, crop }), grp({ id, name, box, child, shapes }).
 */
const { zipWithEntries } = require('./ooxmlFixtures');

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml.';
const W = 12192000;
const H = 6858000;

/** @typedef {[number, number, number, number]} Box x, y, w, h in EMU */

/** @param {Box | undefined} box @param {{ rot?: number, flipH?: boolean, child?: Box }} [o] */
function xfrm(box, o = {}) {
    if (!box) return '';
    const attrs = `${o.rot ? ` rot="${o.rot}"` : ''}${o.flipH ? ' flipH="1"' : ''}`;
    const child = o.child ? `<a:chOff x="${o.child[0]}" y="${o.child[1]}"/><a:chExt cx="${o.child[2]}" cy="${o.child[3]}"/>` : '';
    return `<a:xfrm${attrs}><a:off x="${box[0]}" y="${box[1]}"/><a:ext cx="${box[2]}" cy="${box[3]}"/>${child}</a:xfrm>`;
}

/** @param {{ type?: string, idx?: string } | undefined} ph */
function phXml(ph) {
    if (!ph) return '<p:nvPr/>';
    return `<p:nvPr><p:ph${ph.type ? ` type="${ph.type}"` : ''}${ph.idx ? ` idx="${ph.idx}"` : ''}/></p:nvPr>`;
}

/**
 * A run: plain text, or { text, font?, size?, bold?, color?, scheme? }.
 * @param {string | { text: string, font?: string, size?: number, bold?: boolean, color?: string, scheme?: string }} run
 */
function runXml(run) {
    const r = typeof run === 'string' ? { text: run } : run;
    const fill = r.color ? `<a:solidFill><a:srgbClr val="${r.color}"/></a:solidFill>` : r.scheme ? `<a:solidFill><a:schemeClr val="${r.scheme}"/></a:solidFill>` : '';
    const font = r.font ? `<a:latin typeface="${r.font}"/>` : '';
    const attrs = `lang="en-US"${r.size ? ` sz="${r.size * 100}"` : ''}${r.bold ? ' b="1"' : ''}`;
    return `<a:r><a:rPr ${attrs}>${fill}${font}</a:rPr><a:t>${r.text}</a:t></a:r>`;
}

/**
 * @param {{ id: number, name?: string, ph?: { type?: string, idx?: string }, box?: Box, rot?: number,
 *   text?: string | string[], runs?: any[], algn?: string, fill?: string, line?: string, fit?: 'shrink' | 'grow',
 *   geom?: string, lstStyle?: string }} s
 */
function sp(s) {
    const paragraphs = s.runs ? [s.runs] : (Array.isArray(s.text) ? s.text : s.text === undefined ? [] : [s.text]).map((t) => [t]);
    const fit = s.fit === 'shrink' ? '<a:normAutofit/>' : s.fit === 'grow' ? '<a:spAutoFit/>' : '';
    const pPr = s.algn ? `<a:pPr algn="${s.algn}"/>` : '';
    const body = s.text === undefined && !s.runs ? '' : `<p:txBody><a:bodyPr>${fit}</a:bodyPr><a:lstStyle>${s.lstStyle ?? ''}</a:lstStyle>${paragraphs.map((runs) => `<a:p>${pPr}${runs.map(runXml).join('')}</a:p>`).join('')}</p:txBody>`;
    const fill = s.fill ? `<a:solidFill><a:srgbClr val="${s.fill}"/></a:solidFill>` : '';
    const line = s.line ? `<a:ln w="12700"><a:solidFill><a:srgbClr val="${s.line}"/></a:solidFill></a:ln>` : '';
    const geom = s.box ? `<a:prstGeom prst="${s.geom ?? 'rect'}"><a:avLst/></a:prstGeom>` : '';
    return `<p:sp><p:nvSpPr><p:cNvPr id="${s.id}" name="${s.name ?? `Shape ${s.id}`}"/><p:cNvSpPr/>${phXml(s.ph)}</p:nvSpPr>`
        + `<p:spPr>${xfrm(s.box, { rot: s.rot })}${geom}${fill}${line}</p:spPr>${body}</p:sp>`;
}

/** @param {{ id: number, name?: string, rId: string, box: Box, crop?: { l?: number, t?: number, r?: number, b?: number } }} s */
function pic(s) {
    const c = s.crop;
    const crop = c ? `<a:srcRect${c.l ? ` l="${c.l}"` : ''}${c.t ? ` t="${c.t}"` : ''}${c.r ? ` r="${c.r}"` : ''}${c.b ? ` b="${c.b}"` : ''}/>` : '';
    return `<p:pic><p:nvPicPr><p:cNvPr id="${s.id}" name="${s.name ?? `Picture ${s.id}`}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>`
        + `<p:blipFill><a:blip r:embed="${s.rId}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill>`
        + `<p:spPr>${xfrm(s.box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

/** @param {{ id: number, name?: string, box: Box, child: Box, rot?: number, shapes: string[] }} g */
function grp(g) {
    return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${g.id}" name="${g.name ?? `Group ${g.id}`}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>`
        + `<p:grpSpPr>${xfrm(g.box, { rot: g.rot, child: g.child })}</p:grpSpPr>${g.shapes.join('')}</p:grpSp>`;
}

/** @param {string} bg the inner XML of p:bg, '' for none @param {string[]} shapes @param {string} [name] */
function cSld(bg, shapes, name) {
    return `<p:cSld${name ? ` name="${name}"` : ''}>${bg ? `<p:bg>${bg}</p:bg>` : ''}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>`
        + `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join('')}</p:spTree></p:cSld>`;
}

const bgPicture = (/** @type {string} */ rId) => `<p:bgPr><a:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr>`;
const bgSolid = (/** @type {string} */ hex) => `<p:bgPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill><a:effectLst/></p:bgPr>`;

/** @param {{ name?: string, colors?: Record<string, string>, major?: string, minor?: string }} [t] */
function themeXml(t = {}) {
    const colors = { dk1: '000000', lt1: 'FFFFFF', dk2: '1F2937', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72', ...t.colors };
    const clr = Object.entries(colors).map(([k, v]) => (k === 'dk1' || k === 'lt1') ? `<a:${k}><a:sysClr val="${k === 'dk1' ? 'windowText' : 'window'}" lastClr="${v}"/></a:${k}>` : `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('');
    const font = (/** @type {string} */ face) => `<a:latin typeface="${face}"/><a:ea typeface=""/><a:cs typeface=""/>`;
    return `${DECL}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${t.name ?? 'Fixture'}"><a:themeElements>`
        + `<a:clrScheme name="Fixture">${clr}</a:clrScheme><a:fontScheme name="Fixture"><a:majorFont>${font(t.major ?? 'Calibri Light')}</a:majorFont><a:minorFont>${font(t.minor ?? 'Calibri')}</a:minorFont></a:fontScheme>`
        + '<a:fmtScheme name="Fixture"><a:fillStyleLst/><a:lnStyleLst/><a:effectStyleLst/><a:bgFillStyleLst/></a:fmtScheme></a:themeElements></a:theme>';
}

const TX_STYLES = '<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="4400" b="0"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>'
    + '<p:bodyStyle><a:lvl1pPr><a:buChar char="•"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle>'
    + '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles>';
const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

/** @param {Array<[string, string, string]>} rels [id, type, target] */
function relsXml(rels) {
    return `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.includes('/') ? type : REL + type}" Target="${target}"/>`).join('')}</Relationships>`;
}

/**
 * @typedef {{ bg?: string, shapes: string[], media?: Record<string, string>, showMasterSp?: boolean }} PartSpec
 *   media maps a relationship id to a media file name under ppt/media/
 * @typedef {PartSpec & { name: string }} LayoutSpec
 * @typedef {PartSpec & { layout?: number, hidden?: boolean }} SlideSpec  layout: 1-based
 * @param {{ size?: [number, number], theme?: Parameters<typeof themeXml>[0], master: PartSpec, layouts: LayoutSpec[], slides: SlideSpec[] }} spec
 */
async function deckPptx(spec) {
    const [cx, cy] = spec.size ?? [W, H];
    /** @type {Array<[string, string | Buffer]>} */
    const entries = [];
    const overrides = [['/ppt/presentation.xml', `${CT}presentation.main+xml`], ['/ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'], ['/ppt/slideMasters/slideMaster1.xml', `${CT}slideMaster+xml`]];
    const media = new Set();
    /** @param {PartSpec} p */
    const mediaRels = (p) => Object.entries(p.media ?? {}).map(([id, file]) => { media.add(file); return /** @type {[string, string, string]} */ ([id, 'image', `../media/${file}`]); });
    const sms = (/** @type {PartSpec} */ p) => (p.showMasterSp === false ? ' showMasterSp="0"' : '');

    const layoutIds = spec.layouts.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rIdL${i + 1}"/>`).join('');
    entries.push(['ppt/slideMasters/slideMaster1.xml', `${DECL}<p:sldMaster ${NS}>${cSld(spec.master.bg ?? '', spec.master.shapes)}${CLR_MAP}<p:sldLayoutIdLst>${layoutIds}</p:sldLayoutIdLst>${TX_STYLES}</p:sldMaster>`]);
    entries.push(['ppt/slideMasters/_rels/slideMaster1.xml.rels', relsXml([...spec.layouts.map((_, i) => /** @type {[string, string, string]} */ ([`rIdL${i + 1}`, 'slideLayout', `../slideLayouts/slideLayout${i + 1}.xml`])), ['rIdT', 'theme', '../theme/theme1.xml'], ...mediaRels(spec.master)])]);
    spec.layouts.forEach((l, i) => {
        entries.push([`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${DECL}<p:sldLayout ${NS}${sms(l)}>${cSld(l.bg ?? '', l.shapes, l.name)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`]);
        entries.push([`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, relsXml([['rIdM', 'slideMaster', '../slideMasters/slideMaster1.xml'], ...mediaRels(l)])]);
        overrides.push([`/ppt/slideLayouts/slideLayout${i + 1}.xml`, `${CT}slideLayout+xml`]);
    });
    spec.slides.forEach((s, i) => {
        const attrs = `${s.hidden ? ' show="0"' : ''}${sms(s)}`;
        entries.push([`ppt/slides/slide${i + 1}.xml`, `${DECL}<p:sld ${NS}${attrs}>${cSld(s.bg ?? '', s.shapes)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`]);
        entries.push([`ppt/slides/_rels/slide${i + 1}.xml.rels`, relsXml([['rIdLayout', 'slideLayout', `../slideLayouts/slideLayout${s.layout ?? 1}.xml`], ...mediaRels(s)])]);
        overrides.push([`/ppt/slides/slide${i + 1}.xml`, `${CT}slide+xml`]);
    });
    entries.push(['ppt/theme/theme1.xml', themeXml(spec.theme)]);
    for (const file of media) entries.push([`ppt/media/${file}`, PNG_1X1]);
    const sldIds = spec.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join('');
    entries.push(['ppt/presentation.xml', `${DECL}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="${cy}" cy="${cx}"/></p:presentation>`]);
    entries.push(['ppt/_rels/presentation.xml.rels', relsXml([['rIdM1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...spec.slides.map((_, i) => /** @type {[string, string, string]} */ ([`rIdS${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])), ['rIdT1', 'theme', 'theme/theme1.xml']])]);
    entries.push(['_rels/.rels', relsXml([['rId1', 'officeDocument', 'ppt/presentation.xml']])]);
    const types = `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>`
        + `${overrides.map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join('')}</Types>`;
    return zipWithEntries([['[Content_Types].xml', types], ...entries]);
}

/** The master every reference deck uses: placeholders, a logo and a background picture. */
function referenceMaster() {
    return {
        bg: bgPicture('rIdBg'), media: { rIdBg: 'background.png', rIdLogo: 'logo.png' },
        shapes: [
            sp({ id: 2, name: 'Title Placeholder 1', ph: { type: 'title' }, box: [838200, 365125, 10515600, 1325563], text: '' }),
            sp({ id: 3, name: 'Text Placeholder 2', ph: { type: 'body', idx: '1' }, box: [838200, 1825625, 10515600, 4351338], text: '' }),
            sp({ id: 4, name: 'Footer Placeholder 3', ph: { type: 'ftr', idx: '11' }, box: [4038600, 6356350, 4114800, 365125], text: '' }),
            sp({ id: 5, name: 'Slide Number Placeholder 4', ph: { type: 'sldNum', idx: '12' }, box: [8610600, 6356350, 2743200, 365125], text: '' }),
            pic({ id: 6, name: 'Logo', rId: 'rIdLogo', box: [11277600, 152400, 762000, 381000] }),
        ],
    };
}

/** See the header: the reference deck for geometry, background, roles and the hit map. */
function layoutDeck() {
    const fullBleed = pic({ id: 2, name: 'Photo', rId: 'rIdPhoto', box: [0, 0, W, H] });
    return deckPptx({
        master: referenceMaster(),
        layouts: [
            { name: 'Title and Content', shapes: [sp({ id: 2, name: 'Title 1', ph: { type: 'title' }, box: [609600, 304800, 10972800, 1143000], text: '' }), sp({ id: 3, name: 'Content Placeholder 2', ph: { idx: '1' }, text: '' })] },
            { name: 'Photo', bg: bgSolid('202020'), shapes: [] },
        ],
        slides: [
            { layout: 1, shapes: [
                sp({ id: 2, name: 'Title 1', ph: { type: 'title' }, text: 'De eerste computers' }),
                sp({ id: 3, name: 'Content Placeholder 2', ph: { idx: '1' }, text: ['Rekenen met relais', 'Later met buizen'] }),
                sp({ id: 4, name: 'Stamp', box: [9144000, 4572000, 1828800, 914400], rot: 2700000, text: 'Draft', fill: 'FF0000' }),
            ] },
            { layout: 1, media: { rIdPic: 'chip.png' }, shapes: [
                sp({ id: 2, name: 'Title 1', ph: { type: 'title' }, box: [457200, 457200, 9144000, 914400], runs: [{ text: '1971: De microprocessor', font: 'Arial', size: 28, bold: true, color: '1F2937' }] }),
                grp({ id: 5, name: 'Group 4', box: [1000000, 2000000, 4000000, 2000000], child: [0, 0, 2000000, 1000000], shapes: [
                    sp({ id: 6, name: 'Caption', box: [0, 0, 2000000, 250000], text: 'Intel 4004' }),
                    pic({ id: 7, name: 'Chip', rId: 'rIdPic', box: [0, 250000, 1000000, 750000], crop: { l: 10000, r: 10000 } }),
                ] }),
            ] },
            { layout: 1, hidden: true, shapes: [sp({ id: 2, name: 'Title 1', ph: { type: 'title' }, text: 'Verborgen' })] },
            { layout: 2, media: { rIdPhoto: 'photo.png' }, shapes: [
                fullBleed,
                sp({ id: 3, name: 'TextBox 2', box: [609600, 457200, 7315200, 1066800], runs: [{ text: 'Een foto als achtergrond', font: 'Arial', size: 36, bold: true, color: 'FFFFFF' }] }),
                sp({ id: 4, name: 'TextBox 3', box: [609600, 1828800, 2743200, 457200], runs: [{ text: 'Een veel te lange tekst die nooit in dit kleine vak past, hoe je het ook draait of keert, want het vak is klein.', font: 'Arial', size: 24, color: 'FFFFFF' }] }),
                sp({ id: 5, name: 'TextBox 4', box: [1828800, 1981200, 2743200, 457200], text: 'Overlap' }),
                sp({ id: 6, name: 'TextBox 5', box: [11582400, 3048000, 1828800, 457200], text: 'Half off' }),
                sp({ id: 7, name: 'TextBox 6', box: [609600, 6400800, 2438400, 304800], runs: [{ text: 'Bron: archief', font: 'Arial', size: 10, color: 'FFFFFF' }] }),
                sp({ id: 8, name: 'TextBox 7', box: [11277600, 6400800, 609600, 304800], runs: [{ text: '4', font: 'Arial', size: 10, color: 'FFFFFF' }] }),
            ] },
        ],
    });
}

/** Ten slides on the reference master, each a title, a body and on every second one a picture. */
function tenSlideDeck() {
    const slides = Array.from({ length: 10 }, (_, i) => ({
        layout: 1, media: /** @type {Record<string, string>} */ (i % 2 ? { rIdPic: 'chip.png' } : {}),
        shapes: [
            sp({ id: 2, name: 'Title 1', ph: { type: 'title' }, text: `${1950 + i * 5}: een stap in de geschiedenis van de computer` }),
            sp({ id: 3, name: 'Content Placeholder 2', ph: { idx: '1' }, box: i % 2 ? [838200, 1825625, 5181600, 4351338] : undefined, text: ['Eerste punt van deze dia met wat uitleg', 'Tweede punt van deze dia', 'Derde punt'] }),
            ...(i % 2 ? [pic({ id: 4, name: 'Picture 3', rId: 'rIdPic', box: [6172200, 1825625, 5181600, 4351338] })] : []),
        ],
    }));
    return deckPptx({ master: referenceMaster(), layouts: [{ name: 'Title and Content', shapes: [sp({ id: 2, name: 'Title 1', ph: { type: 'title' }, text: '' }), sp({ id: 3, name: 'Content Placeholder 2', ph: { idx: '1' }, text: '' })] }], slides });
}

/** A deck from the product's own presentation builder (text boxes with direct formatting). */
async function productDeck() {
    const { normalizeDeck } = require('../core/documents/deckModel');
    const { buildPresentation } = require('../core/documents/office/officegen');
    const deck = normalizeDeck({ title: 'Historie', subtitle: 'Van relais tot chip', slides: [
        { title: 'De eerste computers', bullets: ['Relais', 'Buizen'] },
        { title: 'Transistors', bullets: ['Kleiner', 'Sneller', 'Zuiniger'] },
        { title: 'Bedankt', layout: 'closing', body: 'Vragen?' },
    ] });
    return (await buildPresentation({ deck: /** @type {import('../core/documents/deckModel').Deck} */ (/** @type {unknown} */ (deck)) })).buffer;
}

module.exports = { deckPptx, layoutDeck, tenSlideDeck, productDeck, sp, pic, grp, bgPicture, bgSolid, themeXml, SLIDE_W: W, SLIDE_H: H, PNG_1X1 };
