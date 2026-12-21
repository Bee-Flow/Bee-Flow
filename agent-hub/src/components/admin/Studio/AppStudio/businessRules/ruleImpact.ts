import type { AppDefinition } from '../inspector/appDefinition';
import type { ModelTable } from '../tables/tablesManagerModel';
import { sampleTables } from './exampleData';
import type { Item } from './rules';

/** Include the previous tables on a moved or removed rule. Follow action wiring, including component events. */
export function impact(items: Item[], tables: ModelTable[], definition: AppDefinition | null) {
    const changed = items.filter(item => item.change !== 'active');
    const ids = new Set<string>();
    for (const { rule, current } of changed.length ? changed : items) {
        for (const id of sampleTables(rule, tables).keys()) ids.add(id);
        if (current) for (const id of sampleTables(current, tables).keys()) ids.add(id);
    }
    const actions = definition?.actions ?? {};
    function references(value: unknown, seen: Set<string>): boolean {
        if (typeof value === 'string' && Object.hasOwn(actions, value) && !seen.has(value)) {
            seen.add(value);
            return references(actions[value], seen);
        }
        if (!value || typeof value !== 'object') return false;
        if ('tableId' in value && typeof value.tableId === 'string' && ids.has(value.tableId)) return true;
        return Object.values(value).some(child => references(child, seen));
    }
    const screens = definition?.screens?.filter(screen => references(screen, new Set())) ?? [];
    return {
        tables: tables.filter(table => ids.has(table.id)).map(table => table.name || table.key),
        screens: screens.map(screen => screen.name || screen.id),
    };
}
