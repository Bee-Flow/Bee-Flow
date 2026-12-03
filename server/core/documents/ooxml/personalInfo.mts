/**
 * Two edits of an Office package that deal with what a file says about its people.
 *
 *   setProperties(pkg, args)         write document properties (title, subject, keywords, category,
 *                                    description, creator, last modified by, company, manager, custom)
 *   removePersonalInfo(pkg, args)    take the personal details out of the file's metadata
 *
 * Both change only the elements they name, by splices; every other property and every other byte
 * of the part stays as it was, and a part the file lacks is created with its content type and
 * relationship. Both report exactly what they changed, in plain words, and (for the removal) what
 * they left and why. Sensitivity labels are never removed: removing one can break an organisation's
 * policy. Nothing is written when there was nothing to change.
 */
import { readCustom, APP_FIELDS, CORE_FIELDS, isLabelProperty, type AppField } from './docProps.mts';
import { TextBudget } from './metaText.mts';
import type { OoxmlPackage } from './package.mts';
import { peopleLeftBehind } from './personalLeft.mts';
import { renameNames } from './personalRename.mts';
import { scanPeople } from './peopleScan.mts';
import { hasPlaceholder, openExistingProps, openProps, refusal, type EditedProperty, type PropertyValue } from './propsEdit.mts';
import { stripPackageImages, type ImageStripReport } from './personalImages.mts';

export interface SetPropertiesArgs {
    title?: string;
    subject?: string;
    keywords?: string;
    category?: string;
    description?: string;
    creator?: string;
    lastModifiedBy?: string;
    company?: string;
    manager?: string;
    /** Custom properties by name; null removes one. */
    custom?: Record<string, PropertyValue | null>;
}

export interface PropertyChange extends EditedProperty {
    group: 'core' | 'app' | 'custom';
    property: string;
}

export interface SetPropertiesResult {
    changes: PropertyChange[];
    /** What was asked for and already was so. */
    unchanged: string[];
    summary: string[];
}

const CORE_SETTABLE = ['title', 'subject', 'keywords', 'category', 'description', 'creator', 'lastModifiedBy'] as const;
const APP_SETTABLE: ReadonlyArray<[keyof SetPropertiesArgs, AppField]> = [['company', 'Company'], ['manager', 'Manager']];
const KNOWN_ARGS = new Set<string>([...CORE_SETTABLE, 'company', 'manager', 'custom']);
const MAX_CUSTOM_NAME = 255;

function checkText(label: string, value: unknown): string {
    if (typeof value !== 'string') throw refusal(`The ${label} has to be text.`);
    if (hasPlaceholder(value)) throw refusal(`The ${label} still contains a privacy placeholder such as [person_1]. Give the real value.`);
    return value;
}

function checkCustom(custom: unknown): Array<[string, PropertyValue | null]> {
    if (custom === null || typeof custom !== 'object' || Array.isArray(custom)) throw refusal('The custom properties have to be a list of names with values.');
    return Object.entries(custom as Record<string, unknown>).map(([name, value]) => {
        if (name === '' || name.length > MAX_CUSTOM_NAME) throw refusal(`A custom property name has to be 1 to ${MAX_CUSTOM_NAME} characters.`);
        if (isLabelProperty(name)) throw refusal('Sensitivity labels are part of the organisation\'s policy and are not changed here.');
        if (name.includes('\0') || hasPlaceholder(name)) throw refusal('That custom property name cannot be used.');
        if (value === null) return [name, null];
        if (typeof value === 'number' && !Number.isFinite(value)) throw refusal(`The value of the custom property "${name}" is not a usable number.`);
        if (typeof value === 'string') checkText(`custom property "${name}"`, value);
        else if (typeof value !== 'number' && typeof value !== 'boolean') throw refusal(`The value of the custom property "${name}" has to be text, a number, true/false or null.`);
        return [name, value as PropertyValue];
    });
}

/** The arguments checked as a whole before anything is written. */
function validated(args: unknown): { fields: Array<[string, string]>; custom: Array<[string, PropertyValue | null]> } {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw refusal('Give the properties to set as a list of names with values.');
    const given = args as Record<string, unknown>;
    for (const key of Object.keys(given)) if (!KNOWN_ARGS.has(key)) throw refusal(`The property "${key}" cannot be set. The ones that can: title, subject, keywords, category, description, creator, lastModifiedBy, company, manager and custom properties.`);
    const fields: Array<[string, string]> = [];
    for (const key of [...CORE_SETTABLE, 'company', 'manager']) {
        if (given[key] !== undefined) fields.push([key, checkText(key, given[key])]);
    }
    return { fields, custom: given.custom === undefined ? [] : checkCustom(given.custom) };
}

function sentence(c: PropertyChange): string {
    const name = c.group === 'custom' ? `custom property "${c.property}"` : c.property;
    if (c.action === 'added') return `Added ${name}.`;
    if (c.action === 'removed') return `Removed ${name}.`;
    if (c.action === 'cleared') return `Emptied ${name}.`;
    return `Changed ${name}.`;
}

export function setProperties(pkg: OoxmlPackage, args: unknown): SetPropertiesResult {
    const { fields, custom } = validated(args);
    const result: SetPropertiesResult = { changes: [], unchanged: [], summary: [] };
    const record = (group: PropertyChange['group'], property: string, done: EditedProperty): void => {
        if (done.action === 'unchanged') result.unchanged.push(property);
        else result.changes.push({ group, property, ...done });
    };
    const edits = new Map<string, ReturnType<typeof openProps>>();
    const edit = (kind: 'core' | 'app' | 'custom'): ReturnType<typeof openProps> => {
        const found = edits.get(kind) ?? openProps(pkg, kind);
        edits.set(kind, found);
        return found;
    };
    for (const [key, value] of fields) {
        const core = (CORE_SETTABLE as readonly string[]).includes(key);
        const spec = core ? CORE_FIELDS[key as keyof typeof CORE_FIELDS] : APP_FIELDS[(APP_SETTABLE.find(([k]) => k === key) as [string, AppField])[1]];
        record(core ? 'core' : 'app', key, edit(core ? 'core' : 'app').set(spec, value));
    }
    for (const [name, value] of custom) {
        const target = value === null ? edits.get('custom') ?? openExistingProps(pkg, 'custom') : edit('custom');
        if (target) edits.set('custom', target);
        record('custom', name, target ? (value === null ? target.removeCustom(name) : target.setCustom(name, value)) : { before: null, after: null, action: 'unchanged' });
    }
    for (const e of edits.values()) e.commit();
    result.summary = result.changes.map(sentence);
    if (!result.changes.length) result.summary.push('Nothing needed changing.');
    return result;
}

export interface RemovePersonalInfoArgs {
    /** Keep the custom properties (labels are kept either way). */
    keepCustom?: boolean;
    /** Also take the metadata out of JPEG, PNG and TIFF pictures inside the file. */
    images?: boolean;
}

export interface RemovePersonalInfoResult {
    removed: string[];
    left: string[];
    counts: { commentAuthors: number; trackedChangeAuthors: number; namesRewritten: number; customProperties: number; peopleParts: number };
    images: ImageStripReport | null;
    /** True when the file held nothing to remove. */
    nothingToRemove: boolean;
}

function cleanCore(pkg: OoxmlPackage, removed: string[]): void {
    const edit = openExistingProps(pkg, 'core');
    if (!edit) return;
    const note = (done: EditedProperty, text: string): void => { if (done.action !== 'unchanged') removed.push(text); };
    note(edit.clear(CORE_FIELDS.creator), 'Cleared the author name.');
    note(edit.clear(CORE_FIELDS.lastModifiedBy), 'Cleared the name of the person who saved the file last.');
    note(edit.remove(CORE_FIELDS.lastPrinted), 'Removed the date the file was last printed.');
    if (edit.get(CORE_FIELDS.revision) !== null) note(edit.set(CORE_FIELDS.revision, '1'), 'Reset the revision number to 1.');
    edit.commit();
}

function cleanApp(pkg: OoxmlPackage, removed: string[]): void {
    const edit = openExistingProps(pkg, 'app');
    if (!edit) return;
    const note = (done: EditedProperty, text: string): void => { if (done.action !== 'unchanged') removed.push(text); };
    note(edit.clear(APP_FIELDS.Company), 'Cleared the company name.');
    note(edit.clear(APP_FIELDS.Manager), 'Cleared the manager name.');
    note(edit.clear(APP_FIELDS.Template), 'Cleared the template path.');
    if (edit.get(APP_FIELDS.TotalTime) !== null) note(edit.set(APP_FIELDS.TotalTime, '0'), 'Reset the total editing time to 0 minutes.');
    edit.commit();
}

function cleanCustom(pkg: OoxmlPackage, keep: boolean, removed: string[]): number {
    const edit = openExistingProps(pkg, 'custom');
    if (!edit || keep) return 0;
    const count = edit.removeCustomWhere(isLabelProperty);
    edit.commit();
    if (count) removed.push(count === 1 ? 'Removed 1 custom property.' : `Removed ${count} custom properties.`);
    return count;
}

export async function removePersonalInfo(pkg: OoxmlPackage, args: unknown): Promise<RemovePersonalInfoResult> {
    const given = (args ?? {}) as RemovePersonalInfoArgs;
    if (typeof given !== 'object' || Array.isArray(given)) throw refusal('Give the options as a list of names with values.');
    for (const key of ['keepCustom', 'images'] as const) {
        if (given[key] !== undefined && typeof given[key] !== 'boolean') throw refusal(`The option "${key}" has to be true or false.`);
    }
    const removed: string[] = [];
    const scan = scanPeople(pkg);
    const labels = readCustom(pkg, new TextBudget({ maxChars: 0, maxItems: 0 })).labels;
    cleanCore(pkg, removed);
    cleanApp(pkg, removed);
    const customCount = cleanCustom(pkg, given.keepCustom === true, removed);
    const renamed = renameNames(pkg, scan);
    removed.push(...renamed.removed);
    const images = given.images === true ? await stripPackageImages(pkg) : null;
    if (images?.cleaned.length) removed.push(`Took the metadata (camera, date, position) out of ${images.cleaned.length === 1 ? '1 picture' : `${images.cleaned.length} pictures`}.`);
    return {
        removed,
        left: peopleLeftBehind(pkg, {
            labels: labels.length, keepCustom: given.keepCustom === true, images: given.images === true,
            imagesSkipped: images?.skipped ?? [], hasMarkup: scan.comments + scan.trackedChanges > 0,
        }),
        counts: {
            commentAuthors: renamed.commentAuthors, trackedChangeAuthors: renamed.trackedChangeAuthors, namesRewritten: renamed.places,
            customProperties: customCount, peopleParts: renamed.peoplePartsRemoved.length,
        },
        images,
        nothingToRemove: removed.length === 0,
    };
}
