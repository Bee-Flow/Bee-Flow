/**
 * The 'package.probe' worker job: what a package is and which parts it holds,
 * read without changing anything. The format modules build their inspect views
 * on the same package; this one needs no format knowledge.
 */
import type { FormatInfo, OoxmlPackage, PartInfo } from './package.mts';

export interface PackageProbe {
    format: FormatInfo;
    sourceSize: number;
    sourceHash: string;
    parts: PartInfo[];
}

export function run(pkg: OoxmlPackage): { result: PackageProbe } {
    return { result: { format: pkg.format, sourceSize: pkg.sourceSize, sourceHash: pkg.sourceHash, parts: pkg.partNames().map((name) => pkg.partInfo(name)) } };
}
