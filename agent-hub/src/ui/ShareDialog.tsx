import { useTranslation } from '@/hooks/useTranslation';
import { Dialog } from './Dialog';
import type { ItemHome } from './HomeChip';

/**
 * ShareDialog: the one way to see and change who can open an item (proposal
 * 5.7.12). The same from a chat, a meeting, a document and a project. Roles by
 * name: Owner, Editor, Viewer.
 *
 * CONTRACT (redesign round 2): the project-frame group owns the final dialog
 * (people picker, project move, organisation); the props stay as they are, and
 * each area passes its own load/save callbacks.
 */
export type ShareRole = 'owner' | 'editor' | 'viewer';

export interface SharePerson {
    id: string;
    name: string;
    role: ShareRole;
}

export interface ShareDialogProps {
    open: boolean;
    onClose: () => void;
    /** The item's name, used in the title ("Share Kantoorverhuizing"). */
    itemName: string;
    home: ItemHome;
    people: SharePerson[];
    /** Whether the person may change sharing (owners); otherwise the dialog only shows who has access. */
    canManage: boolean;
    onAddPerson?: (personId: string, role: ShareRole) => Promise<void>;
    onChangeRole?: (personId: string, role: ShareRole) => Promise<void>;
    onRemovePerson?: (personId: string) => Promise<void>;
    /** "Move to project…" / "Move out of project"; the area shows its own confirmation. */
    onMoveHome?: () => void;
}

export function ShareDialog({ open, onClose, itemName, people }: ShareDialogProps) {
    const { t } = useTranslation();
    const roleLabel = (r: ShareRole) => t(`ui_kit.role.${r}`, r === 'owner' ? 'Owner' : r === 'editor' ? 'Editor' : 'Viewer');
    return (
        <Dialog open={open} onClose={onClose} title={t('ui_kit.share.title', 'Share {name}', { name: itemName })}
            description={t('ui_kit.share.who', '{count} can open this', { count: people.length })}>
            <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="share-people">
                {people.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3">
                        <span className="truncate">{p.name}</span>
                        <span className="text-[var(--ui-text-muted)]">{roleLabel(p.role)}</span>
                    </li>
                ))}
            </ul>
        </Dialog>
    );
}
