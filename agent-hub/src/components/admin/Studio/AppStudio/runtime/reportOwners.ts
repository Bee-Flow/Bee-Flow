import { appliedNotes, contextFor, drillLevels, drilledBinding, withContext, type DrillLevel, type ReportFilter } from './reportClauses';

/**
 * Which visual a measures binding belongs to, and what the screen's report context makes of it.
 *
 * A binding is a plain object of the definition; the node whose prop holds it is found once per
 * screen walk (AppDataScope's collectDataBindings registers it) and kept under the binding's
 * identity. The component and the fetch layer both hand the same object to `reportBinding`, so
 * both arrive at the same query and the same cache key.
 */

interface Owner { id: string; levels: DrillLevel[]; labels: string[] }

const owners = new WeakMap<object, Owner>();

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Register the measures bindings held by the props of a node (shallow), under the node's id. */
export function registerNodeOwners(node: unknown): void {
    if (!isObject(node) || typeof node.id !== 'string' || !isObject(node.props)) return;
    const props = node.props;
    const levels = drillLevels(props.drill);
    const labels = levels.map((l) => String(l.path ?? l.date ?? ''));
    for (const value of Object.values(props)) {
        if (isObject(value) && value.kind === 'measures') owners.set(value, { id: node.id, levels, labels });
    }
}

/** The id of the node a measures binding belongs to, or null (a binding the walk has not met). */
export function ownerIdOf(binding: unknown): string | null {
    return isObject(binding) ? (owners.get(binding)?.id ?? null) : null;
}

/** What a scope carries of the report context: the `ui` root and the screen it is on. */
export interface ReportScope {
    ui?: unknown;
    screen?: unknown;
}

/** The steps a chart passed in its drill, from the `ui` root (empty when none). */
export function drillStepsOf(scope: ReportScope | null | undefined, nodeId: string | null): readonly unknown[] {
    const ui = scope?.ui;
    const drill = isObject(ui) && isObject(ui.drill) ? ui.drill : null;
    return nodeId && drill && Array.isArray(drill[nodeId]) ? drill[nodeId] as unknown[] : [];
}

/**
 * The binding as this visual reads it: a drilled chart on the level it stands on, and the
 * filters of the screen it follows added to it. Anything but a measures binding comes back as it is.
 */
export function reportBinding<B>(binding: B, scope: ReportScope | null | undefined): B {
    if (!isObject(binding) || binding.kind !== 'measures' || !scope) return binding;
    const owner = owners.get(binding);
    let next: Record<string, unknown> = binding;
    if (owner && owner.levels.length) next = drilledBinding(next, owner.levels, drillStepsOf(scope, owner.id), owner.labels);
    const screen = isObject(scope.screen) && typeof scope.screen.id === 'string' ? scope.screen.id : null;
    const ui = scope.ui;
    const filters = screen && isObject(ui) && isObject(ui.filters) && isObject(ui.filters[screen]) ? ui.filters[screen] as Record<string, ReportFilter> : null;
    next = withContext(next, contextFor(filters, owner?.id ?? null));
    return next as B;
}

/** What the visual of `binding` is filtered by that no filter bar shows (a click on another chart, a drill-through), as "name: value". */
export function filteredByNotes(binding: unknown, scope: ReportScope | null | undefined): string[] {
    const screen = isObject(scope?.screen) && typeof scope.screen.id === 'string' ? scope.screen.id : null;
    const ui = scope?.ui;
    const filters = screen && isObject(ui) && isObject(ui.filters) && isObject(ui.filters[screen]) ? ui.filters[screen] as Record<string, ReportFilter> : null;
    return appliedNotes(filters, ownerIdOf(binding));
}
