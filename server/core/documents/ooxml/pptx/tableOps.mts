import { drawingRuns } from '../runText.mts';
import { tableRowsOf } from '../tableRows.mts';
import { boxToEmu, isOffSlide, prefixesAt, runPropsXml, type DrawingPrefixes, type EmuBox } from './drawingXml.mts';
import { nextShapeId, touched, type OpHandler } from './editContext.mts';
import { OpArgs } from './opArgs.mts';
import { insertShape } from './shapeOps.mts';
import { opSlides } from './targets.mts';

const TABLE_URI = 'http://schemas.openxmlformats.org/drawingml/2006/table';
const MEDIUM_STYLE_2_ACCENT_1 = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';

function frameXml(px: DrawingPrefixes, id: number, box: EmuBox, rows: string[][]): string {
    const { p, a, declare } = px;
    const { x, y, w, h } = box;
    const width = Math.round(w / rows[0]!.length);
    const height = Math.round(h / rows.length);
    const grid = `<${a}tblGrid>${`<${a}gridCol w="${width}"/>`.repeat(rows[0]!.length)}</${a}tblGrid>`;
    const data = rows.map((row, i) => {
        const cells = row.map((text) => {
            const runs = drawingRuns(a, runPropsXml(a, { sizePt: 14, bold: i === 0 }), text);
            return `<${a}tc><${a}txBody><${a}bodyPr/><${a}lstStyle/><${a}p>${runs}</${a}p></${a}txBody><${a}tcPr/></${a}tc>`;
        }).join('');
        return `<${a}tr h="${height}">${cells}</${a}tr>`;
    }).join('');
    const props = `<${a}tblPr firstRow="1" bandRow="1"><${a}tableStyleId>${MEDIUM_STYLE_2_ACCENT_1}</${a}tableStyleId></${a}tblPr>`;
    return `<${p}graphicFrame${declare}><${p}nvGraphicFramePr><${p}cNvPr id="${id}" name="Table ${id}"/><${p}cNvGraphicFramePr/><${p}nvPr/></${p}nvGraphicFramePr>`
        + `<${p}xfrm><${a}off x="${Math.round(x)}" y="${Math.round(y)}"/><${a}ext cx="${Math.round(w)}" cy="${Math.round(h)}"/></${p}xfrm>`
        + `<${a}graphic><${a}graphicData uri="${TABLE_URI}"><${a}tbl>${props}${grid}${data}</${a}tbl></${a}graphicData></${a}graphic></${p}graphicFrame>`;
}

export const addTable: OpHandler = (ctx, op, i) => {
    const a = new OpArgs({ ...op, slides: op.slides ?? op.slide }, i);
    const slides = opSlides(ctx, a);
    const given = a.box('box', { full: true });
    const unit = a.unit();
    const rows = tableRowsOf(op.rows);
    if (a.error || !slides || !given) return { error: a.error as string };
    if (!rows) return a.refuse('Give "rows" as 1–100 rows of text cells with the same number of columns (1–32).');
    const box = boxToEmu(given, unit, ctx.model.slideSize) as EmuBox;
    if (isOffSlide(box, ctx.model.slideSize)) return a.refuse('The table must fit on the slide.');
    const refs: string[] = [];
    for (const slide of slides) {
        const id = nextShapeId(ctx, slide);
        if (!insertShape(ctx, slide, (tree) => frameXml(prefixesAt(tree), id, box, rows), 'front')) {
            return a.refuse(`Slide ${slide.number} has no shape tree for the table.`);
        }
        refs.push(touched(ctx, slide, String(id)));
    }
    return { summary: `Added a native table with ${rows.length} rows to ${refs.length} slide(s).`, refs };
};
