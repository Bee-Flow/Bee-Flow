/**
 * The 'meta.inspect' worker job: the metadata view of an Office package
 * (./metadata.mts) with its facts line (./flags.mts), read without changing anything.
 *
 *   args    { images?: boolean, coordinates?: boolean }     both optional; see MetadataOptions
 *   result  { sourceHash, metadata: OfficeMetadata, flags: OfficeFlags }
 */
import { readFlags, type OfficeFlags } from './flags.mts';
import { readMetadata, type MetadataOptions, type OfficeMetadata } from './metadata.mts';
import { refusal } from './propsEdit.mts';
import type { OoxmlPackage } from './package.mts';
import { scanPeople } from './peopleScan.mts';

export interface MetaInspectResult {
    sourceHash: string;
    metadata: OfficeMetadata;
    flags: OfficeFlags;
}

function optionsOf(args: unknown): MetadataOptions {
    if (args === undefined || args === null) return {};
    if (typeof args !== 'object' || Array.isArray(args)) throw refusal('The options have to be a list of names with values.');
    const given = args as Record<string, unknown>;
    const out: MetadataOptions = {};
    for (const key of ['images', 'coordinates'] as const) {
        if (given[key] === undefined) continue;
        if (typeof given[key] !== 'boolean') throw refusal(`The option "${key}" has to be true or false.`);
        out[key] = given[key] as boolean;
    }
    return out;
}

export async function run(pkg: OoxmlPackage, args: unknown): Promise<{ result: MetaInspectResult }> {
    const options = optionsOf(args);
    const scan = scanPeople(pkg);
    const metadata = await readMetadata(pkg, { ...options, scan });
    const flags = await readFlags(pkg, { metadata, scan });
    return { result: { sourceHash: pkg.sourceHash, metadata, flags } };
}
