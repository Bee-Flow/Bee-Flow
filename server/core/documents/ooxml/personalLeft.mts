/**
 * What removing personal information leaves in a file, said in plain words, so the
 * person knows what is still there and why. Only what the package actually holds is listed.
 */
import { readApp } from './docProps.mts';
import { TextBudget } from './metaText.mts';
import type { OoxmlPackage } from './package.mts';
import { pictureParts, type ImageStripReport } from './personalImages.mts';

export interface LeftContext {
    labels: number;
    keepCustom: boolean;
    images: boolean;
    imagesSkipped: ImageStripReport['skipped'];
    /** Comments or tracked changes were present. */
    hasMarkup: boolean;
}

function settingsHoldRsids(pkg: OoxmlPackage): boolean {
    if (pkg.format.family !== 'document') return false;
    const rel = pkg.relationships(pkg.format.mainPart).find((r) => !r.external && r.partName !== null && r.type.endsWith('/settings'));
    const part = rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
    return part !== undefined && pkg.readText(part).includes('rsid');
}

function hasCustomXml(pkg: OoxmlPackage): boolean {
    return pkg.partNames().some((name) => name.toLowerCase().startsWith('customxml/') && !name.toLowerCase().endsWith('.rels'));
}

function hasThumbnail(pkg: OoxmlPackage): boolean {
    return pkg.relationships('').some((r) => r.type.endsWith('/thumbnail'));
}

export function peopleLeftBehind(pkg: OoxmlPackage, ctx: LeftContext): string[] {
    const left: string[] = ['The text, tables and pictures of the file were not changed: a name written in the content stays.'];
    if (ctx.labels) left.push(`Sensitivity labels (${ctx.labels}) were kept: removing a label can break the organisation's policy.`);
    if (ctx.keepCustom) left.push('Custom properties were kept, as asked.');
    if (ctx.hasMarkup) left.push('The dates and times of comments and tracked changes were kept.');
    if (settingsHoldRsids(pkg)) left.push('Editing-session ids (rsid) were left: they hold no names, and removing them would rewrite most of the document.');
    if (hasThumbnail(pkg)) left.push('The small preview picture of the first page was kept: it shows what the first page shows.');
    if (hasCustomXml(pkg)) left.push('Custom data parts (customXml) were kept: they can hold names from a document management system.');
    if (readApp(pkg, new TextBudget({ maxChars: 0, maxItems: 0 })).hyperlinkBase) left.push('The hyperlink base address was kept: it decides where relative links go.');
    if (!ctx.images && pictureParts(pkg).length) left.push('Pictures inside the file were not checked: ask for them to be cleaned to remove camera, date and position data.');
    for (const s of ctx.imagesSkipped) left.push(`The picture ${s.part} was left as it is: ${s.reason}.`);
    return left;
}
