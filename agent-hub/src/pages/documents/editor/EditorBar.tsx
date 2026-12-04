// The one editor bar of an open document (FRONTEND-REDESIGN 5.5, increment 10):
// the page header of the editor template. The same five controls in the same
// order for a text page, a designed document, a template being filled in, a
// spreadsheet and a notebook: back to the place the document was opened from
// (documentPlace), Edit, Share, the Download menu
// and the three-dot menu. Edit is the one AI button: it opens the regular chat
// with the document beside it; beside a chat there is none (the chat is right
// there). A notebook keeps its own Ask Bee. Between the name and the controls: where the
// document lives (the home chip, which opens Share) and its save state. Every
// other tool of the old toolbars sits in the two menus.

import { Download, Pencil, Share2, Sparkles, type LucideIcon } from 'lucide-react';
import type React from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { ItemHome } from '@/ui/HomeChip';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { useDocumentPlace } from './documentPlace';

export interface EditorMenuItem {
    id: string;
    label: string;
    icon?: LucideIcon;
    onSelect: () => void;
    disabled?: boolean;
    danger?: boolean;
}

export interface EditorBarProps {
    name: string;
    /** Renames where the name stands; absent for a reader. */
    onRename?: (name: string) => void;
    /** Beside a chat: the crumb closes the panel instead of going back to the library. */
    isPanel: boolean;
    onLeave: () => void;
    /** The home chip, with the Share dialog behind it where the reader may open it (editorBarParts useEditorShare). */
    home: React.ReactNode;
    /** The save state and who else is here. */
    status?: React.ReactNode;
    /** A notebook's own chat, open or not. */
    askBee?: { onClick: () => void; pressed?: boolean; disabled?: boolean };
    /** Edit: the regular chat with this document beside it (absent beside a chat). */
    onEdit?: () => void;
    /** Share: only its owner changes who can open a document; for anyone else it says so. */
    share: { onClick: () => void; disabled?: boolean; hint: string };
    downloads: EditorMenuItem[];
    more: EditorMenuItem[];
}

/** Where an open document lives, from what the server says about its sharing and project. */
export function homeOf(doc: { projectId?: string | null; sharing?: { audience?: string; sharedUserIds?: unknown[]; sharedGroups?: unknown[] } }, projectLabel: string): ItemHome {
    if (doc.projectId) return { kind: 'project', projectName: projectLabel };
    const audience = doc.sharing?.audience;
    if (audience === 'organisation') return { kind: 'organisation' };
    if (audience === 'restricted') {
        const count = (doc.sharing?.sharedUserIds?.length || 0) + (doc.sharing?.sharedGroups?.length || 0);
        return { kind: 'people', count: Math.max(1, count) };
    }
    return { kind: 'private' };
}

export default function EditorBar({ name, onRename, isPanel, onLeave, home, status, askBee, onEdit, share, downloads, more }: EditorBarProps) {
    const { t } = useTranslation();
    const place = useDocumentPlace();
    const origin = place === 'project' ? t('documents_editor.bar.library', 'Library') : t('doc_redesign.bar.documents', 'Documents');
    // Beside a chat the crumb still says where the document lives (as in a notebook); it closes the panel.
    const askLabel = t('doc_redesign.bar.ask_bee', 'Ask Bee');
    const editLabel = t('documents_overview.edit', 'Edit');
    const shareLabel = t('doc_redesign.bar.share', 'Share');
    return (
        <PageHeader
            title={name || t('documents.untitled', 'Untitled document')}
            onRename={onRename}
            crumbs={[{ label: origin, onClick: onLeave }]}
            home={(
                <div className="flex min-w-0 items-center gap-2" data-testid="editor-bar-home">
                    <span className="max-sm:hidden">{home}</span>
                    {status}
                </div>
            )}
            secondary={(
                <>
                    {askBee && (
                        <Button size="sm" variant="secondary" icon={Sparkles} onClick={askBee.onClick} disabled={askBee.disabled}
                            aria-pressed={askBee.pressed} aria-label={askLabel} title={askLabel} data-testid="editor-ask-bee">
                            <span className="max-md:hidden">{askLabel}</span>
                        </Button>
                    )}
                    {onEdit && (
                        <Button size="sm" variant="secondary" icon={Pencil} onClick={onEdit} aria-label={editLabel}
                            title={t('documents_overview.edit_hint_ask', 'Let Bee change something or ask a question about it.')} data-testid="editor-edit">
                            <span className="max-md:hidden">{editLabel}</span>
                        </Button>
                    )}
                    <Button size="sm" variant="secondary" icon={Share2} onClick={share.onClick} disabled={share.disabled}
                        aria-label={shareLabel} title={share.hint} data-testid="document-share">
                        <span className="max-md:hidden">{shareLabel}</span>
                    </Button>
                </>
            )}
            primary={<Menu icon={Download} label={t('doc_redesign.bar.download', 'Download')} items={downloads} />}
            more={<Menu items={more} />}
            className="max-sm:gap-2"
        />
    );
}
