// @typecheck
const { pptxHex, assertDataImage, cardFill, filledRect, bulletRuns, addBulletsBody } = require('./officegenPptxBase');
const G = require('../deckGeometry.mts');
const { readableOn, mix: mixHex } = require('../deckThemeOptions');
const { numericColumns } = require('../deckNumbers');

/** The title of a content slide, set the way the preset says. */
function addTitle(slide, title, th) {
    if (!title) return;
    const at = G.titleLayout(th);
    slide.addText(title, { ...at.box, fontSize: at.size, bold: true, color: th.titleColor, fontFace: th.titleFont, valign: 'middle', fit: 'shrink' });
    if (at.rule) slide.addShape('rect', filledRect(at.rule, th.accentOnSlide).rect);
}

function addCover(pptx, deck, th, /** @type {{ title?: string, author?: string | null, date?: string | null, notes?: string | null }} */ { title, author, date, notes } = {}) {
    const slide = pptx.addSlide({ masterName: 'BF_COVER' });
    const templ = !!th.template;
    const split = !templ && th.coverStyle === 'split';
    const light = !templ && th.coverStyle === 'light';
    // On a template's picture the words wear the text colour resolved
    // against it; the preset's accent block/light/split does not apply.
    const titleColor = templ ? th.coverText : (light ? th.accentOnSlide : (split ? th.accentOnSlide : th.onAccent));
    const subColor = templ ? th.coverText : (light || split ? th.text : th.onAccent);
    const metaColor = templ ? th.coverMuted : (light || split ? th.muted : th.onAccent);
    const at = G.coverLayout(th);
    slide.addText(title || deck.title || 'Presentation', {
        ...at.title, fontSize: G.FONT.coverTitle, bold: true, color: titleColor, fontFace: th.titleFont, valign: 'bottom', fit: 'shrink',
    });
    if (deck.subtitle) {
        slide.addText(deck.subtitle, { ...at.sub, fontSize: G.FONT.coverSub, color: subColor, fontFace: th.bodyFont, valign: 'top', transparency: light || split || templ ? 0 : 10, fit: 'shrink' });
    }
    const meta = [author || deck.author, date || deck.date].filter(Boolean).join('  ·  ');
    if (meta) {
        slide.addText(meta, { ...at.meta, fontSize: G.FONT.coverMeta, color: metaColor, fontFace: th.bodyFont, transparency: light || split || templ ? 0 : 20 });
    }
    if (notes) slide.addNotes(String(notes));
    return slide;
}

function tableCellOptions(th, { header = false, rowIndex = 0, numeric = false } = {}) {
    const base = { fontFace: th.bodyFont, align: numeric ? 'right' : 'left', valign: 'middle' };
    const none = { type: 'none' };
    const line = { type: 'solid', pt: 0.75, color: th.tableLine };
    if (th.tableStyle === 'banded') {
        if (header) return { ...base, bold: true, color: th.tableHeaderText, fill: { color: th.tableHeaderFill }, border: { type: 'solid', pt: 0.5, color: th.tableLine } };
        return { ...base, color: th.text, fill: { color: rowIndex % 2 === 1 ? th.tableBand : th.background }, border: { type: 'solid', pt: 0.5, color: th.tableLine } };
    }
    if (th.tableStyle === 'lines') {
        if (header) return { ...base, bold: true, color: th.accentOnSlide, border: [none, none, { type: 'solid', pt: 1.5, color: th.accentOnSlide }, none] };
        return { ...base, color: th.text, border: [none, none, line, none] };
    }
    // minimal
    if (header) return { ...base, bold: true, color: th.accentOnSlide, border: none };
    return { ...base, color: th.text, border: none };
}

function addTableSlide(slide, s, th, top) {
    const t = s.table;
    // A column of numbers ("25.000", "94%", "€ 8,40") is right-aligned, its header too, as on the PDF deck.
    const numeric = numericColumns(t);
    const header = t.columns.map((c, ci) => ({ text: String(c), options: tableCellOptions(th, { header: true, numeric: numeric[ci] }) }));
    const rows = t.rows.map((r, ri) => r.map((v, ci) => ({
        text: typeof v === 'number' ? String(v) : String(v ?? ''),
        options: tableCellOptions(th, { rowIndex: ri, numeric: numeric[ci] }),
    })));
    const at = G.tableLayout(s, top);
    slide.addTable([header, ...rows], {
        x: at.table.x, y: at.table.y, w: at.table.w, colW: at.colW,
        fontSize: at.size, fontFace: th.bodyFont, color: th.text,
        autoPage: false, rowH: at.rowH, valign: 'middle',
    });
    if (at.text) addBulletsBody(slide, s, th, at.text);
}

function addImageSlide(slide, s, th, top) {
    const data = assertDataImage(s.image.dataUrl, `slide "${s.title || '?'}" image`);
    // The box follows the picture's own proportions — see deckGeometry fitBox for why not `sizing`.
    const at = G.imageLayout(s, top);
    if (at.text) addBulletsBody(slide, s, th, at.text);
    slide.addImage({ data, ...at.image });
}

function addQuoteSlide(slide, s, th, top) {
    // A large quote mark in the accent tint sets the tone; the words stay in
    // the text colour and read on their own.
    const at = G.quoteLayout(s, top);
    slide.addText('“', { ...at.mark, fontSize: G.FONT.quoteMark, bold: true, color: th.statFill, fontFace: th.titleFont, valign: 'top', margin: 0 });
    slide.addText(s.quote.text, {
        ...at.quote, fontSize: G.FONT.quote, italic: true, color: th.text, fontFace: th.titleFont, valign: 'middle', fit: 'shrink',
    });
    if (s.quote.attribution) {
        slide.addShape('rect', filledRect(at.rule, th.accentOnSlide).rect);
        slide.addText(s.quote.attribution, { ...at.by, fontSize: G.FONT.quoteBy, color: th.muted, fontFace: th.bodyFont, valign: 'middle' });
    }
    if (at.text) addBulletsBody(slide, s, th, at.text);
}

function addTwoColumnSlide(slide, s, th, top) {
    const at = G.twoColumnLayout(s, top);
    at.columns.forEach((b, i) => {
        const col = s.columns[i];
        // Each column on a soft card, its heading on an accent tab.
        slide.addShape('roundRect', { ...b.card, rectRadius: 0.1, fill: cardFill(th), line: { color: th.statFill, width: 0, transparency: 100 } });
        if (b.tab && b.title) {
            slide.addShape('rect', filledRect(b.tab, th.accentOnSlide).rect);
            slide.addText(col.title, { ...b.title, fontSize: G.FONT.columnTitle, bold: true, color: th.text, fontFace: th.titleFont, valign: 'middle' });
        }
        if (col.bullets.length) {
            slide.addText(bulletRuns(col.bullets, th, { fontSize: G.FONT.columnBullets, subSize: G.FONT.columnSub }), { ...b.bullets, valign: 'top', fontFace: th.bodyFont, fit: 'shrink' });
        }
    });
    if (at.body) slide.addText(s.body, { ...at.body, fontSize: G.FONT.columnBody, color: th.muted, fontFace: th.bodyFont, fit: 'shrink' });
}

function addSectionSlide(pptx, s, th) {
    const slide = pptx.addSlide({ masterName: 'BF_SECTION' });
    // A template's section slide is its picture without a panel: the words wear the picture's colours.
    const at = G.sectionLayout();
    slide.addText(s.title || '', { ...at.title, fontSize: G.FONT.sectionTitle, bold: true, color: th.template ? th.pictureText : th.accentOnSlide, fontFace: th.titleFont, valign: 'bottom', fit: 'shrink' });
    const sub = s.body || s.bullets.map((b) => b.text).join('  ·  ');
    if (sub) slide.addText(sub, { ...at.sub, fontSize: G.FONT.sectionSub, color: th.template ? th.pictureText : th.muted, fontFace: th.bodyFont, valign: 'top', fit: 'shrink' });
    return slide;
}

function addClosingSlide(pptx, s, th) {
    const lines = [s.body, ...s.bullets.map((b) => b.text)].filter(Boolean).join('\n');
    return addCover(pptx, { title: s.title || 'Thank you', subtitle: lines || null }, th, { title: s.title || 'Thank you' });
}

const PPTX_CHART_TYPE = Object.freeze({ column: 'bar', bar: 'bar', line: 'line', area: 'area', pie: 'pie', donut: 'doughnut' });

/**
 * A NATIVE chart — editable in PowerPoint and Collabora, its data a real
 * sheet inside the file. Colours, fonts and grid come from the theme so a
 * chart sits in the deck like a table does.
 */
function addChartSlide(pptx, slide, s, th, top) {
    const c = s.chart;
    const at = G.chartLayout(s, top);
    const box = at.chart;
    if (at.text) addBulletsBody(slide, s, th, at.text);
    const circular = c.type === 'pie' || c.type === 'donut';
    // An UNSTACKED area chart paints every series from the axis up, later
    // series on top: an opaque big series hides a small one completely.
    // So the biggest is drawn first and the fills are translucent.
    const overlapArea = c.type === 'area' && !c.stacked && c.series.length > 1;
    const order = overlapArea
        ? c.series.map((ser, i) => ({ i, peak: Math.max(...ser.values.filter((v) => typeof v === 'number'), 0) })).sort((/** @type {{ peak: number; }} */ a, /** @type {{ peak: number; }} */ b) => b.peak - a.peak).map((x) => x.i)
        : c.series.map((_, i) => i);
    // A gap stays a gap (null, drawn as one by displayBlanksAs); a pie has no
    // negative slice, the same clamp as the SVG chart.
    /** @param {unknown} v */
    const cell = (v) => (typeof v !== 'number' ? null : (circular ? Math.max(0, v) : v));
    const data = order.map((i) => ({ name: c.series[i].name || `Series ${i + 1}`, labels: c.labels, values: c.series[i].values.map(cell) }));
    // A pie colours its slices, every other chart its series.
    const colours = circular
        ? c.labels.map((_, i) => th.chartColors[i % th.chartColors.length])
        : order.map((i) => th.chartColors[i % th.chartColors.length]);
    const font = th.bodyFont;
    // The marks follow the data-viz spec: recessive hairline grid, no axis
    // lines, thin bars with a surface gap between neighbours, 2pt lines with
    // ringed markers, value labels only where they stay sparse.
    const grid = pptxHex(mixHex(`#${th.background}`, `#${th.text}`, 0.12), th.tableLine);
    const points = c.labels.length * c.series.length;
    const sparse = points <= 12;
    const opts = {
        ...box,
        chartColors: colours,
        displayBlanksAs: 'gap',
        chartArea: { fill: { color: th.background }, roundedCorners: false },
        plotArea: { fill: { color: th.background } },
        showLegend: c.series.length > 1 || circular,
        legendPos: circular ? 'r' : 'b', legendColor: th.muted, legendFontFace: font, legendFontSize: 10,
        showTitle: !!c.title, title: c.title || undefined, titleColor: th.text, titleFontFace: font, titleFontSize: 13,
        dataLabelColor: th.text, dataLabelFontFace: font, dataLabelFontSize: 10,
    };
    if (circular) {
        Object.assign(opts, {
            showPercent: c.showValues, showValue: false, showLabel: false, showLeaderLines: false,
            dataLabelPosition: c.type === 'donut' ? 'ctr' : 'bestFit',
            dataBorder: { pt: 2, color: th.background },
            ...(c.type === 'donut' ? { holeSize: 62 } : {}),
        });
        opts.dataLabelColor = pptxHex(readableOn(`#${th.chartColors[0]}`, null, 3), th.text);
    } else {
        Object.assign(opts, {
            showValue: c.showValues && sparse, dataLabelFormatCode: '#,##0.##',
            catAxisLabelColor: th.muted, catAxisLabelFontFace: font, catAxisLabelFontSize: 10, catAxisLineShow: false, catGridLine: { style: 'none' },
            valAxisLabelColor: th.muted, valAxisLabelFontFace: font, valAxisLabelFontSize: 9, valAxisLineShow: false,
            valGridLine: { color: grid, style: 'solid', size: 0.5 }, valAxisLabelFormatCode: '#,##0.##',
            ...(c.unit ? { showValAxisTitle: true, valAxisTitle: c.unit, valAxisTitleColor: th.muted, valAxisTitleFontFace: font, valAxisTitleFontSize: 9 } : {}),
        });
        if (c.type === 'column' || c.type === 'bar') {
            Object.assign(opts, {
                barDir: c.type === 'bar' ? 'bar' : 'col',
                barGrouping: c.stacked ? 'stacked' : 'clustered',
                // Thin marks: the gap is wider than the bar; neighbours in a
                // cluster and segments in a stack are parted by the surface.
                barGapWidthPct: c.stacked ? 150 : 110,
                ...(c.stacked ? { dataBorder: { pt: 1.5, color: th.background } } : { barOverlapPct: -8 }),
                dataLabelPosition: c.stacked ? 'ctr' : 'outEnd',
            });
        } else {
            Object.assign(opts, {
                lineSize: 2, lineDataSymbol: 'circle', lineDataSymbolSize: 8,
                lineDataSymbolLineColor: th.background, lineDataSymbolLineSize: 1.5,
                dataLabelPosition: 't',
                ...(c.type === 'area' ? { chartColorsOpacity: c.series.length > 1 ? 22 : 30 } : {}),
                ...(c.type === 'area' && c.stacked ? { barGrouping: 'stacked' } : {}),
            });
        }
    }
    slide.addChart(pptx.ChartType[PPTX_CHART_TYPE[c.type] || 'bar'], data, opts);
}

/**
 * KPI tiles: up to four soft cards, each with an accent bar on the left, the
 * value in the text colour (text never wears the data colour), a quiet
 * label and the change beneath it.
 */
function addStatsSlide(slide, s, th, top) {
    const at = G.statsLayout(s, top);
    s.stats.forEach((t, i) => {
        const b = at.tiles[i];
        slide.addShape('roundRect', { ...b.card, rectRadius: 0.1, fill: cardFill(th), line: { color: th.statFill, width: 0, transparency: 100 } });
        if (t.iconDataUrl) slide.addImage({ data: t.iconDataUrl, ...b.icon });
        slide.addShape('rect', filledRect(b.bar, th.accentOnSlide).rect);
        /** @type {Array<{ text: string, options: Record<string, unknown> }>} */
        const runs = [
            { text: t.value, options: { fontSize: at.valueSize, bold: true, color: th.text, fontFace: th.titleFont, breakLine: true, paraSpaceAfter: G.FONT.statValueAfter } },
            { text: t.label || ' ', options: { fontSize: G.FONT.statLabel, color: th.muted, fontFace: th.bodyFont, charSpacing: 1, breakLine: !!t.delta } },
        ];
        if (t.delta) runs.push({ text: t.delta, options: { fontSize: G.FONT.statLabel, bold: true, color: th.accentOnSlide, fontFace: th.bodyFont } });
        slide.addText(runs, { ...b.text, align: 'left', valign: 'middle', margin: 4, fit: 'shrink' });
    });
    if (at.text) addBulletsBody(slide, s, th, at.text);
}

/**
 * Cards: two to six titled texts on soft cards — in a row up to three, a
 * grid beyond that. A card may carry an icon (rasterised Lucide, in the
 * accent) at its top or a picture across its top.
 */
function addCardsSlide(slide, s, th, top) {
    const at = G.cardsLayout({ body: s.body, cards: s.cards.map((c) => ({ image: c.image && c.image.dataUrl ? c.image : null, icon: !!c.iconDataUrl })) }, top);
    if (at.body) slide.addText(s.body, { ...at.body, fontSize: G.FONT.cardsBody, color: th.text, fontFace: th.bodyFont, valign: 'top', fit: 'shrink' });
    const small = at.small;
    s.cards.forEach((c, i) => {
        const b = at.cards[i];
        slide.addShape('roundRect', { ...b.card, rectRadius: 0.1, fill: cardFill(th), line: { color: th.statFill, width: 0, transparency: 100 } });
        if (b.image) slide.addImage({ data: c.image.dataUrl, ...b.image });
        else if (b.icon) slide.addImage({ data: c.iconDataUrl, ...b.icon });
        else if (b.tab) slide.addShape('rect', filledRect(b.tab, th.accentOnSlide).rect);
        const runs = [];
        if (c.title) runs.push({ text: c.title, options: { fontSize: small ? G.FONT.cardTitleSmall : G.FONT.cardTitle, bold: true, color: th.text, fontFace: th.titleFont, breakLine: !!c.text, paraSpaceAfter: G.FONT.cardTitleAfter } });
        if (c.text) runs.push({ text: c.text, options: { fontSize: small ? G.FONT.cardTextSmall : G.FONT.cardText, color: th.text, fontFace: th.bodyFont } });
        slide.addText(runs, { ...b.text, valign: 'top', margin: 0, fit: 'shrink' });
    });
}

/** A process / timeline: a line across the slide, numbered circles, a title and a line of text under each. */
function addTimelineSlide(slide, s, th, top) {
    const at = G.timelineLayout(s, top);
    slide.addShape('line', { ...at.line, line: { color: th.statFill, width: 4 } });
    const numberColour = pptxHex(readableOn(`#${th.accentOnSlide}`, null, 3), th.background);
    s.steps.forEach((st, i) => {
        const b = at.steps[i];
        // A surface ring around each node, so it reads on the connector.
        slide.addShape('ellipse', { ...b.ring, fill: { color: th.background }, line: { color: th.background, width: 0 } });
        slide.addShape('ellipse', { ...b.dot, fill: { color: th.accentOnSlide }, line: { color: th.accentOnSlide, width: 0 } });
        slide.addText(String(i + 1), { ...b.dot, fontSize: G.FONT.stepNumber, bold: true, color: numberColour, fontFace: th.bodyFont, align: 'center', valign: 'middle', margin: 0 });
        slide.addText(st.title, { ...b.title, fontSize: at.many ? G.FONT.stepTitleMany : G.FONT.stepTitle, bold: true, color: th.text, fontFace: th.titleFont, align: 'center', valign: 'top', fit: 'shrink' });
        if (st.text) slide.addText(st.text, { ...b.text, fontSize: at.many ? G.FONT.stepTextMany : G.FONT.stepText, color: th.muted, fontFace: th.bodyFont, align: 'center', valign: 'top', fit: 'shrink' });
    });
    if (at.body) slide.addText(s.body, { ...at.body, fontSize: G.FONT.stepsBody, color: th.muted, fontFace: th.bodyFont, fit: 'shrink' });
}

module.exports = { addTitle, addCover, addTableSlide, addImageSlide, addQuoteSlide, addTwoColumnSlide, addSectionSlide, addClosingSlide, addChartSlide, addStatsSlide, addCardsSlide, addTimelineSlide };
