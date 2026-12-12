/**
 * The definition a template gives a new app, one recipe for both ways in (the create-from-template
 * route and the assistant's app_apply_template):
 *
 *   1. a deep clone: the built-in templates are shared constants and must never be mutated;
 *   2. the name the app is given, when there is one;
 *   3. canonicalized (defaults filled, duplicate ids re-keyed). A template written by a newer
 *      install is refused rather than stripped to what this one knows;
 *   4. the zone the app's data is computed in (stores/lib/appTimeZone.mts) when the template names
 *      none: the zone given, else the organisation's. The template's own format is kept.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Definition = Record<string, any>;

/**
 * `def` is the app's definition; when `refused` is true it must not be stored, and `copy` (the
 * clone as renamed) is what the refusal reports.
 */
export interface TemplateDefinition {
    refused: boolean;
    def: Definition;
    copy: Definition;
}

export function definitionFromTemplate(templateDefinition: unknown, opts: { name?: string; zone?: string } = {}): TemplateDefinition {
    const { canonicalizeAppDefinition } = nodeRequire('./canonicalize') as {
        canonicalizeAppDefinition: (input: unknown) => { def: Definition; refused?: unknown };
    };
    const { withNewAppTimeZone } = nodeRequire('./defaultAppFormat') as {
        withNewAppTimeZone: (definition: Definition, zone?: string) => Definition;
    };
    const copy = JSON.parse(JSON.stringify(templateDefinition ?? {})) as Definition;
    if (opts.name) copy.meta = { ...(copy.meta ?? {}), name: opts.name };
    const canonical = canonicalizeAppDefinition(copy);
    if (canonical.refused) return { refused: true, def: copy, copy };
    return { refused: false, def: withNewAppTimeZone(canonical.def, opts.zone || undefined), copy };
}
