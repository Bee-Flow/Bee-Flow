import { useMemo } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { libraryIndex, matchesQuery } from './librarySearch';
import BuildingBlocksGroup from '../admin/Studio/AutomationsStudio/BuildingBlocksGroup';
import type { DesignerState } from './useDesignerShell';
import type { AutomationLibrary, AutomationListRow } from './useAutomationLibrary';

type ListLibrary = Pick<AutomationLibrary, 'automations' | 'folders' | 'steps' | 'stepsLoading' | 'stepsLoadFailed' | 'fetchSteps' | 'activeRunIds' | 'onDeleteStep'
    | 'toggleAutomation' | 'duplicateAutomation' | 'exportAutomationJson' | 'copyAutomationId' | 'requestDeleteAutomation'>;

interface DesignerListArgs {
    designer: DesignerState;
    library: ListLibrary;
    automationsAllowed: boolean;
    /** The quick switcher's jump; the flyout and the sidebar both select through it. */
    onPickFromSwitcher: (item: { id?: string; kind?: string; runs?: boolean }) => void;
}

/**
 * What the sidebar's list and the in-editor flyout show: the filtered automations
 * and building blocks, the shared row-props builder, and the blocks group.
 */
export function useDesignerList({ designer: d, library, automationsAllowed, onPickFromSwitcher }: DesignerListArgs) {
    const { t } = useTranslation();
    const { automations, steps, folders } = library;
    const index = useMemo(() => libraryIndex({ automations, steps, folders }, t), [automations, steps, folders, t]);
    const q = d.searchQuery.trim().toLowerCase();
    const match = matchesQuery(q);
    const visibleAutomations = q ? index.entries.filter(({ item }) => match(item)).map(({ row }) => row) : automations;
    const visibleSteps = q ? index.blocks.filter(({ item }) => match(item)).map(({ row }) => row) : steps;

    // Selection goes through the switcher so opening an automation from
    // the flyout also closes an open building block.
    const makeAutomationRowProps = (a: AutomationListRow, { fromFlyout = false } = {}) => ({
        automation: a,
        kind: 'automation',
        canManage: automationsAllowed,
        selected: d.builderAutomationId === a.id,
        liveRunning: library.activeRunIds.has(a.id),
        onSelect: () => {
            if (fromFlyout) d.setListFlyoutOpen(false);
            onPickFromSwitcher({ id: a.id });
        },
        onOpenRuns: automationsAllowed ? () => {
            if (fromFlyout) d.setListFlyoutOpen(false);
            onPickFromSwitcher({ id: a.id, runs: true });
        } : undefined,
        // The open editor owns any unsaved changes and has its own live controls.
        onToggleActive: (d.builderAutomationId || d.liveAutomationId) === a.id
            ? undefined : () => library.toggleAutomation(a),
        onDuplicate: () => library.duplicateAutomation(a),
        onExportJson: () => library.exportAutomationJson(a),
        onMoveToFolder: () => d.setMovingAutomation(a),
        onCopyId: () => library.copyAutomationId(a),
        onDelete: () => library.requestDeleteAutomation(a),
    });

    // While a building block is open the flyout leads with the blocks,
    // opened: the Step builder needs the Steps list (BFSF-404 #3).
    const editingBlock = d.builderStepId !== null;
    const blocksGroup = ({ inFlyout = false } = {}) => (
        <BuildingBlocksGroup
            steps={visibleSteps}
            loading={library.stepsLoading}
            onRetry={library.stepsLoadFailed ? library.fetchSteps : undefined}
            filtering={!!q}
            forceOpen={inFlyout && editingBlock}
            leading={inFlyout && editingBlock}
            selectedId={d.builderStepId || null}
            onOpen={(id) => onPickFromSwitcher({ id, kind: 'block' })}
            onOpenRuns={automationsAllowed ? (id) => onPickFromSwitcher({ id, kind: 'block', runs: true }) : null}
            onDelete={automationsAllowed ? library.onDeleteStep : null}
            onCreate={automationsAllowed ? d.onNewBlock : null}
        />
    );

    return { q, quickSwitcherItems: index.items, visibleAutomations, visibleSteps, makeAutomationRowProps, editingBlock, blocksGroup };
}
