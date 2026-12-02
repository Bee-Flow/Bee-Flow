/**
 * The pictures inside an Office package with their metadata taken out
 * (JPEG, PNG and TIFF; see ./mediaStrip.mts for how a picture is cleaned).
 *
 *   stripPackageImages(pkg)   every such picture is cleaned in place; vector and other formats
 *                             are not looked at. The report names what was cleaned and what was skipped.
 */
import { contentTypeOf } from './contentTypes.mts';
import { stripImageMetadata } from './mediaStrip.mts';
import type { OoxmlPackage } from './package.mts';

export const PICTURE_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/tiff']);

export interface ImageStripReport {
    checked: number;
    cleaned: Array<{ part: string; removed: string[] }>;
    skipped: Array<{ part: string; reason: string }>;
}

/** The parts of the package that are JPEG, PNG or TIFF pictures. */
export function pictureParts(pkg: OoxmlPackage): string[] {
    const types = pkg.contentTypes();
    return pkg.partNames().filter((part) => PICTURE_TYPES.has(contentTypeOf(types, part) ?? ''));
}

export async function stripPackageImages(pkg: OoxmlPackage): Promise<ImageStripReport> {
    const report: ImageStripReport = { checked: 0, cleaned: [], skipped: [] };
    for (const part of pictureParts(pkg)) {
        report.checked += 1;
        const result = await stripImageMetadata(await pkg.readBytes(part));
        if (result.status === 'stripped') {
            pkg.replaceBytes(part, result.bytes);
            report.cleaned.push({ part, removed: result.removed });
        } else if (result.status === 'skipped') {
            report.skipped.push({ part, reason: result.reason });
        }
    }
    return report;
}
