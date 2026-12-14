import { Trash2, Copy, Code2, Hash, Pause, Play, History, FolderInput } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ContextMenuItem } from './ContextMenu';
import { roleOf } from './automationStatus';
import type { AutomationRowProps } from './AutomationRow';

/** Keep the sidebar shortcut and every menu aligned with server/automation/access.js. */
export function allowedActions(row: AutomationRowProps | null | undefined, isAutomation: boolean) {
    const role = row && isAutomation ? roleOf(row.automation) : 'owner';
    if (role === 'none') return { role };
    if (!row || row.canManage === false) return { role, onOpenRuns: row?.onOpenRuns };
    const canEdit = role === 'owner' || role === 'edit';
    return {
        role,
        onOpenRuns: row.onOpenRuns,
        onToggleActive: canEdit ? row.onToggleActive : undefined,
        onMoveToFolder: canEdit ? row.onMoveToFolder : undefined,
        onDuplicate: role !== 'run' ? row.onDuplicate : undefined,
        onExportJson: role !== 'run' ? row.onExportJson : undefined,
        onCopyId: row.onCopyId,
        onDelete: role === 'owner' ? row.onDelete : undefined,
    };
}

interface AutomationMenuOptions {
    isAutomation?: boolean;
    isActive?: boolean;
    onToggleActive?: () => unknown;
    onOpenRuns?: () => unknown;
    onDuplicate?: () => unknown;
    onExportJson?: () => unknown;
    onMoveToFolder?: () => unknown;
    onCopyId?: () => unknown;
    onDelete?: () => unknown;
    t?: TranslateFn | null;
}

/**
 * The per-automation actions menu, in one place.
 *
 * The sidebar row (AutomationRow), the in-editor flyout and every view of the
 * overview (list, cards, board) open the same menu from the same callbacks —
 * index.jsx builds those once in `makeAutomationRowProps`. Keeping the item
 * list here is what stops a fourth surface from growing a menu that is
 * missing "Move to folder…" or spells "Activate" differently.
 *
 * Items are omitted, not disabled, when their callback is absent: a prompt
 * task has no Activate/Pause, and a reader without manage rights gets no
 * Delete. The caller decides which callbacks to hand over; this only draws.
 */
export function buildAutomationMenuItems({
    isAutomation = true,
    isActive,
    onToggleActive,
    onOpenRuns,
    onDuplicate,
    onExportJson,
    onMoveToFolder,
    onCopyId,
    onDelete,
    t = null,
}: AutomationMenuOptions = {}): ContextMenuItem[] {
    const items: ContextMenuItem[] = [];
    const tr = (key: string, en: string) => (t ? t(key, en) : en);
    if (isAutomation && onToggleActive) {
        items.push({
            label: isActive ? tr('studio_misc.menu.pause', 'Pause') : tr('studio_misc.menu.activate', 'Activate'),
            icon: isActive ? <Pause size={13} /> : <Play size={13} />,
            onClick: onToggleActive,
        });
    }
    if (onOpenRuns) items.push({ label: tr('studio_misc.menu.view_runs', 'View runs'), icon: <History size={13} />, onClick: onOpenRuns });
    if (onDuplicate) items.push({ label: tr('studio_misc.menu.duplicate', 'Duplicate'), icon: <Copy size={13} />, onClick: onDuplicate });
    if (onExportJson) items.push({ label: tr('studio_misc.menu.export_json', 'Export'), icon: <Code2 size={13} />, onClick: onExportJson });
    // The keyboard-reachable twin of dragging a row onto a folder. Dragging
    // is the discoverable gesture; this is the one that always works.
    if (onMoveToFolder) items.push({ label: tr('studio_misc.menu.move_to_folder', 'Move to folder…'), icon: <FolderInput size={13} />, onClick: onMoveToFolder });
    if (onCopyId) items.push({ label: tr('studio_misc.menu.copy_id', 'Copy ID'), icon: <Hash size={13} />, onClick: onCopyId });
    if (onDelete) {
        if (items.length) items.push({ separator: true });
        items.push({ label: tr('studio_misc.menu.delete', 'Delete'), icon: <Trash2 size={13} />, onClick: onDelete, danger: true });
    }
    return items;
}
