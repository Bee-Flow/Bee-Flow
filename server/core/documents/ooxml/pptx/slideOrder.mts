import { R_NS } from '../runText.mts';
import { relationshipsTo } from '../rels.mts';
import type { OoxmlPackage } from '../package.mts';
import { childElements, descendants, firstChild, getAttributeNS, replaceInner, sliceOf, type XmlElement } from '../xmlSpans.mts';
import type { PptxEditContext } from './editContext.mts';
import { slideTitle } from './layoutView.mts';
import { P_NS } from './model.mts';

export const SLIDE_ORDER_OPS = new Set(['move_slide', 'reorder_slides', 'delete_slide']);

const slideNumber = (raw: unknown): number => typeof raw === 'number' || typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
const P14_NS = 'http://schemas.microsoft.com/office/powerpoint/2010/main';

/** Every number in a batch refers to the original slide list. */
export function planSlideOrder(ctx: PptxEditContext, ops: readonly Record<string, unknown>[]): void {
    const { pkg, slides } = ctx.model;
    const main = pkg.format.mainPart;
    const doc = pkg.readXml(main);
    const list = firstChild(doc.root, 'sldIdLst', P_NS);
    const nodes = list ? childElements(list, 'sldId', P_NS) : [];
    if (!list || nodes.length !== slides.length || nodes.length === 0) {
        ctx.plan.fail('The slide list could not be read safely.');
        return;
    }
    if ([...descendants(doc.root, 'sectionLst', P14_NS)].length) {
        ctx.plan.fail('This deck uses PowerPoint sections. Slide order within or across those sections is not supported here.');
        return;
    }
    let order = nodes.map((_, i) => i + 1);
    for (const [index, op] of ops.entries()) {
        const i = index + 1;
        const next = changedOrder(order, op);
        if (typeof next === 'string') {
            ctx.plan.fail(next, i);
            return;
        }
        order = next;
        ctx.plan.applied.push({ i, op: String(op.op), ...slideOrderChange(op) });
    }
    const last = ctx.plan.applied.at(-1);
    if (last) last.summary += orderSummary(ctx, order);
    if (order.every((n, i) => n === i + 1) && order.length === nodes.length) return;
    const removed = slides.filter((slide) => !order.includes(slide.number));
    const shownIds = customShowSlideIds(doc.root);
    if (removed.some((slide) => shownIds.has(getAttributeNS(nodes[slide.number - 1]!, R_NS, 'id')?.value))) {
        ctx.plan.fail('A slide to delete is used in a custom slide show. Remove it from that show first.');
        return;
    }
    const removable = new Set(removed.flatMap((slide) => slide.notes ? [slide.part, slide.notes.part] : [slide.part]));
    for (const slide of removed) {
        if (relationshipsTo(pkg, slide.part).some((ref) => ref.source !== main && !removable.has(ref.source))) {
            ctx.plan.fail(`Slide ${slide.number} is linked from a slide that will remain in the presentation.`);
            return;
        }
    }
    ctx.plan.add(main, [replaceInner(doc.source, list, order.map((n) => sliceOf(doc.source, nodes[n - 1]!.span)).join(''))]);
    for (const slide of removed) ctx.plan.actions.push((p) => removeSlideContents(p, slide.part));
}

function customShowSlideIds(root: XmlElement): Set<string | undefined> {
    const shows = firstChild(root, 'custShowLst', P_NS);
    return new Set(shows ? [...descendants(shows, 'sld', P_NS)].map((s) => getAttributeNS(s, R_NS, 'id')?.value) : []);
}

function slideOrderChange(op: Record<string, unknown>): { summary: string; refs?: string[] } {
    if (op.op === 'reorder_slides') return { summary: 'Set the presentation order.' };
    const slide = slideNumber(op.slide);
    const verb = op.op === 'delete_slide' ? 'Deleted' : 'Positioned';
    return { summary: `${verb} original slide ${slide}.`, refs: [`s${slide}/bg`] };
}

function orderSummary(ctx: PptxEditContext, order: readonly number[]): string {
    const { slides } = ctx.deck;
    const names = order.slice(0, 12).map((number, i) => `${i + 1}. ${slideTitle(slides[number - 1]!).slice(0, 100) || '(untitled)'}`);
    return ` Final order: ${names.join(' | ')}${order.length > names.length ? ` | … ${order.length - names.length} more` : ''}.`;
}

/** Remove the slide's private contents, leaving parts still shared by another slide or a master. */
function removeSlideContents(pkg: OoxmlPackage, part: string): void {
    const children = pkg.relationships(part).map((ref) => ref.partName).filter((name): name is string =>
        !!name && ['notesSlides', 'charts', 'media', 'embeddings', 'comments'].some((dir) => name.startsWith(`ppt/${dir}/`)));
    pkg.removePart(part);
    for (const child of children) {
        if (pkg.hasPart(child) && !relationshipsTo(pkg, child).length) removeSlideContents(pkg, child);
    }
}
function changedOrder(order: readonly number[], op: Record<string, unknown>): number[] | string {
    if (op.op === 'reorder_slides') {
        const arranged = Array.isArray(op.order) ? op.order.map(slideNumber) : [];
        return arranged.length === order.length && new Set(arranged).size === order.length && arranged.every((n) => order.includes(n))
            ? arranged : 'Give every remaining original slide number exactly once in "order".';
    }
    const slide = slideNumber(op.slide);
    if (!order.includes(slide)) return 'Name a remaining original slide number in "slide".';
    const rest = order.filter((n) => n !== slide);
    if (op.op === 'delete_slide') return rest.length ? rest : 'A presentation must keep at least one slide.';
    const after = slideNumber(op.after);
    if (after === slide) return [...order];
    if (after !== 0 && !rest.includes(after)) return 'Use 0 for the start or another remaining original slide number in "after".';
    rest.splice(after === 0 ? 0 : rest.indexOf(after) + 1, 0, slide);
    return rest;
}
