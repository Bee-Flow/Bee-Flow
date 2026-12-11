/**
 * What the wizard offers for an integration source: the integrations the owner has connected, each
 * with its actions that list rows, by the names a person reads ("Contacts", "List contacts"), never
 * a tool id to type. An action that changes or sends something is never offered: a load runs it
 * on every schedule. Nor is one that needs a value first (a message id, a search query): the wizard
 * has no field for it, so the load could not run it. An integration without an action that lists rows is offered with none, so the
 * wizard can say so instead of hiding it.
 *
 * The route (routes/studioWarehouse.mts) gives the automation catalog's apps (the same gate the
 * runtime uses: org grant, group grant, personal toggle, credentials) and the tools that gate lets
 * this person use. Pure: no imports.
 */

export type CatalogAction = {
    name: string; label: string; producesList?: boolean; listField?: string | null; sideEffect?: boolean;
    integrationId?: string; integrationLabel?: string;
    /** The action's parameters (JSON Schema); one it requires is a value the wizard has no field for. */
    inputSchema?: { required?: unknown } | null;
};
export type CatalogApp = { id: string; label: string; available: boolean; actions: CatalogAction[] };
export type ListTool = { name: string; label: string; rowsPath: string | null };
export type IntegrationChoice = { id: string; label: string; tools: ListTool[] };

/** Does the action need a value before it runs (a message id, a query, a spreadsheet)? */
const needsInput = (a: CatalogAction): boolean => Array.isArray(a.inputSchema?.required) && a.inputSchema.required.length > 0;

/**
 * An action that hands back rows with nothing to fill in: the catalog says it lists, or its name
 * does, and it requires no parameter (the wizard has no field for one, so a load could not run it).
 */
const listsRows = (a: CatalogAction): boolean => !a.sideEffect && !needsInput(a) && (a.producesList === true || a.name.split('_').includes('list'));

/**
 * The action's label without the words its integration's id already says: the catalog drops the
 * words of the app's name, but an id written otherwise ("twoba" under "2BA", "ms_calendar" under
 * "Microsoft Calendar") left them in ("Twoba list condition databases").
 */
function actionLabel(label: string, integrationId: string): string {
    const said = new Set(integrationId.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
    const words = label.split(' ').filter(Boolean);
    let i = 0;
    while (i < words.length - 1 && said.has(words[i].toLowerCase())) i += 1;
    const rest = words.slice(i).join(' ');
    return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** The connected integrations and their list actions, by name. */
export function integrationChoices(apps: readonly CatalogApp[], usable: ReadonlySet<string>): IntegrationChoice[] {
    const byId = new Map<string, IntegrationChoice>();
    for (const app of apps) {
        if (!app.available) continue;
        for (const a of app.actions) {
            if (!usable.has(a.name)) continue;
            const id = a.integrationId || app.id;
            const choice = byId.get(id) ?? { id, label: a.integrationLabel || app.label, tools: [] };
            byId.set(id, choice);
            if (listsRows(a)) choice.tools.push({ name: a.name, label: actionLabel(a.label, id), rowsPath: a.listField ?? null });
        }
    }
    const out = [...byId.values()];
    for (const c of out) c.tools.sort((x, y) => x.label.localeCompare(y.label));
    return out.sort((x, y) => x.label.localeCompare(y.label));
}
