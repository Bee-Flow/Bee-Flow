/**
 * The 'meta.edit' worker job: one of the two metadata operations on an Office package.
 *
 *   args    { op: 'set_properties', title?, subject?, keywords?, category?, description?, creator?,
 *             lastModifiedBy?, company?, manager?, custom?: { name: value | null } }
 *           { op: 'remove_personal_info', keepCustom?: boolean, images?: boolean }
 *   result  { op, ...the operation's own result }  (./personalInfo.mts)
 *
 * The package is written back only when the operation changed a part.
 */
import { refusal } from './propsEdit.mts';
import type { OoxmlPackage } from './package.mts';
import { removePersonalInfo, setProperties } from './personalInfo.mts';

export const META_OPERATIONS = ['set_properties', 'remove_personal_info'] as const;

export async function run(pkg: OoxmlPackage, args: unknown): Promise<{ result: unknown; changed: boolean }> {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw refusal('Say which operation to run.');
    const { op, ...rest } = args as Record<string, unknown>;
    let result: unknown;
    if (op === 'set_properties') result = setProperties(pkg, rest);
    else if (op === 'remove_personal_info') result = await removePersonalInfo(pkg, rest);
    else throw refusal('That operation is not known. The metadata operations are set_properties and remove_personal_info.');
    const changes = pkg.changes();
    return { result: { op, ...(result as object) }, changed: changes.touched.length + changes.added.length + changes.removed.length > 0 };
}
