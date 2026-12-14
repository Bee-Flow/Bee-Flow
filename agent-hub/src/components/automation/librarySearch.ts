import type { TranslateFn } from '@/hooks/useTranslation';
import { folderPath } from './folderTree';
import type { AutomationLibrary } from './useAutomationLibrary';
import { nodeTypeLabel } from './Builder/flow/nodeDefs';
import { triggerKindOf, triggerLabelOf, triggerTextOf, type AutomationDefinition } from '../admin/Studio/AutomationsStudio/overviewModel';
import type { QuickSwitcherItem } from '../admin/Studio/AutomationsStudio/QuickSwitcher';
import { matchesWords, searchText } from './libraryText';

/** All words may occur in any order. Never index a step's inputs, credentials or sample data. */
export function matchesQuery(query: string) {
    const matches = matchesWords(query);
    return (item: QuickSwitcherItem) => {
        const text = item.search ?? searchText(item.title, item.subtitle, item.kindLabel);
        return matches(text);
    };
}

export function libraryIndex({ automations, folders, steps }: Pick<AutomationLibrary, 'automations' | 'folders' | 'steps'>, t: TranslateFn) {
    const paths = new Map(folders.map(f => [f.id, folderPath(folders, f.id)]));
    const entries = automations.map(row => {
        const title = row.title || t('studio_misc.overview.untitled_automation', 'Untitled automation');
        const trigger = triggerTextOf(row, t);
        const folder = row.folderId ? paths.get(row.folderId) : '';
        const definition = row.definition as AutomationDefinition | undefined;
        const kind = triggerKindOf(row);
        const names = Array.isArray(definition?.steps)
            ? definition.steps.flatMap(step => [
                step?.label, nodeTypeLabel(step?.type, t), step?.appId, step?.app, step?.integrationId,
            ]) : [];
        const item: QuickSwitcherItem = {
            id: row.id, kind: 'automation', title,
            subtitle: [folder, trigger].filter(Boolean).join(' · '),
            kindLabel: t('studio_misc.overview.col_automation', 'Automation'),
            search: searchText(title, row.description, folder, trigger, triggerLabelOf(kind, t), ...names),
        };
        return { row, item };
    });
    const blocks = steps.map(row => {
        const title = row.title || t('automation_library.untitled_block', 'Untitled building block');
        const subtitle = typeof row.description === 'string' ? row.description : '';
        const item: QuickSwitcherItem = {
            id: row.id, kind: 'block', title, subtitle,
            kindLabel: t('automation_library.block', 'Building block'),
            search: searchText(title, subtitle),
        };
        return { row, item };
    });
    return { entries, blocks, items: [...entries, ...blocks].map(entry => entry.item) };
}
