import type React from 'react';
import { useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Download, FolderInput, FolderOutput, Palette, Pencil, RefreshCw, RotateCcw, Sparkles, Trash2, UsersRound } from 'lucide-react';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { IconButton } from '@/ui/IconButton';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import type { MeetingNote } from './meetingDetailTypes';

/**
 * The meeting page's header (redesign 5.6): "Meetings / <title>", the home
 * chip (where the meeting lives; opens the Share dialog), Ask Bee and Share,
 * and one menu for the rest: Rename, Regenerate notes, Notes style, Export,
 * Move to project, Copy transcript, Edit speakers, Re-transcribe, Delete. Only
 * what this viewer may do is in the menu; with nothing left the menu is not drawn.
 *
 * Parity with the page before the redesign (2026-11-28): the owner renames from
 * a pencil right after the title (the old title was editable in place), and
 * newer / older go to the neighbouring meeting of the list, which the old rail
 * beside the meeting made one click.
 */
export interface MeetingPageHeaderProps {
    meeting: MeetingNote;
    /** The home chip with the Share dialog behind it (ItemHomeControl). */
    home: React.ReactNode;
    /** Back to the list ("Meetings" crumb); absent where there is no list to go back to. */
    onBack?: () => void;
    /** "Move to project…", or "Move out of project" for a meeting that lives in one: the Share dialog's move. */
    onMove?: () => void;
    /** The share control (owner: who can open it; reader: who shared it); null inside a project. */
    share?: React.ReactNode;
    onToggleChat?: () => void;
    chatVisible?: boolean;
    onRename?: (title: string) => Promise<void>;
    onRegenerate?: () => void;
    onNotesStyle?: () => void;
    onExport?: (format: string) => void;
    onCopyTranscript?: () => void;
    onEditSpeakers?: () => void;
    onReprocess?: () => void;
    onDelete?: () => void;
    busy?: boolean;
    /** No audio and nothing to recover it from: Re-transcribe cannot work. */
    audioGone?: boolean;
    /** The neighbouring meetings of the list (newest first); absent where there is no list. */
    onNewer?: (() => void) | null;
    onOlder?: (() => void) | null;
}

export default function MeetingPageHeader(props: MeetingPageHeaderProps) {
    const { meeting, home, onBack, share, onToggleChat, chatVisible = false, onRename } = props;
    const { t } = useTranslation();
    const [renaming, setRenaming] = useState(false);
    const canEdit = meeting.isOwner !== false;
    const title = meeting.title || t('meetings.untitled', 'Untitled meeting');
    const items = menuItems(props, t, canEdit, () => setRenaming(true));

    return (
        <>
            <PageHeader
                title={title}
                crumbs={onBack ? [{ label: t('meetings_page.title', 'Meetings'), onClick: onBack }] : []}
                home={home}
                titleAction={canEdit && onRename ? (
                    <IconButton icon={Pencil} size="sm" label={t('meetings_page.rename', 'Rename')} onClick={() => setRenaming(true)} data-testid="meeting-rename" />
                ) : undefined}
                secondary={(
                    <>
                        <Neighbours onNewer={props.onNewer} onOlder={props.onOlder} />
                        {onToggleChat && (
                            <Button variant={chatVisible ? 'secondary' : 'ghost'} size="sm" icon={Sparkles} onClick={onToggleChat}
                                aria-pressed={chatVisible} aria-label={t('meetings_page.ask_bee', 'Ask Bee')} data-testid="meeting-ask-bee">
                                <span className="hidden sm:inline">{t('meetings_page.ask_bee', 'Ask Bee')}</span>
                            </Button>
                        )}
                        {/* On a phone the home chip is the way in (the Share dialog); the header has no room for both. */}
                        {share ? <span className="hidden sm:inline-flex">{share}</span> : null}
                    </>
                )}
                more={items.length > 0 ? <Menu items={items} label={t('meetings_page.more', 'More for this meeting')} /> : null}
            />
            {renaming && onRename && (
                <RenameDialog initial={meeting.title || ''} onClose={() => setRenaming(false)} onSave={onRename} />
            )}
        </>
    );
}

/** Newer / older meeting of the list: the one click the old rail beside the meeting gave. */
function Neighbours({ onNewer, onOlder }: { onNewer?: (() => void) | null; onOlder?: (() => void) | null }) {
    const { t } = useTranslation();
    if (!onNewer && !onOlder) return null;
    return (
        <span className="hidden items-center md:inline-flex" data-testid="meeting-neighbours">
            <IconButton icon={ChevronUp} size="sm" label={t('meetings_v2.newer', 'Newer meeting')} onClick={onNewer ?? undefined} disabled={!onNewer} />
            <IconButton icon={ChevronDown} size="sm" label={t('meetings_v2.older', 'Older meeting')} onClick={onOlder ?? undefined} disabled={!onOlder} />
        </span>
    );
}

type T = ReturnType<typeof useTranslation>['t'];

/** "Move to project…", or "Move out of project" for a meeting that lives in one; its owner's only. */
function moveItem(p: MeetingPageHeaderProps, t: T, canEdit: boolean) {
    if (!canEdit || !p.onMove) return null;
    return p.meeting.projectId
        ? { id: 'move', icon: FolderOutput, label: t('project_frame.move.out', 'Move out of project'), onSelect: p.onMove }
        : { id: 'move', icon: FolderInput, label: t('project_frame.move.to', 'Move to project…'), onSelect: p.onMove };
}

function menuItems(p: MeetingPageHeaderProps, t: T, canEdit: boolean, startRename: () => void) {
    const items = [
        canEdit && p.onRename && { id: 'rename', icon: Pencil, label: t('meetings_page.rename', 'Rename'), onSelect: startRename },
        canEdit && p.onRegenerate && { id: 'regenerate', icon: RefreshCw, label: t('meetings_page.regenerate', 'Regenerate notes'), onSelect: p.onRegenerate, disabled: !!p.busy },
        p.onNotesStyle && { id: 'style', icon: Palette, label: t('meetings_page.notes_style', 'Notes style'), onSelect: p.onNotesStyle },
        p.onExport && { id: 'md', icon: Download, label: t('meetings.export_md', 'Export as Markdown'), onSelect: () => p.onExport?.('md') },
        p.onExport && { id: 'txt', icon: Download, label: t('meetings.export_txt', 'Export as Text'), onSelect: () => p.onExport?.('txt') },
        moveItem(p, t, canEdit),
        p.onCopyTranscript && { id: 'copy', icon: Copy, label: t('meetings.copy_transcript', 'Copy transcript'), onSelect: p.onCopyTranscript },
        p.onEditSpeakers && { id: 'speakers', icon: UsersRound, label: t('meeting_notes.edit_speakers', 'Edit speakers'), onSelect: p.onEditSpeakers },
        // Owner-only (the server refuses everyone else), and never when the audio is gone for good.
        canEdit && p.onReprocess && { id: 'reprocess', icon: RotateCcw, label: t('meetings.retranscribe', 'Re-transcribe'), onSelect: p.onReprocess, disabled: !!p.busy || !!p.audioGone },
        canEdit && p.onDelete && { id: 'delete', icon: Trash2, label: t('meetings_page.delete', 'Delete meeting'), onSelect: p.onDelete, danger: true },
    ];
    return items.filter((i): i is Exclude<typeof i, false | undefined | null> => !!i);
}

function RenameDialog({ initial, onClose, onSave }: { initial: string; onClose: () => void; onSave: (title: string) => Promise<void> }) {
    const { t } = useTranslation();
    const [value, setValue] = useState(initial);
    const [busy, setBusy] = useState(false);
    const next = value.trim();
    const save = async () => {
        if (!next || next === initial) { onClose(); return; }
        setBusy(true);
        try { await onSave(next); onClose(); } finally { setBusy(false); }
    };
    return (
        <Dialog open onClose={onClose} title={t('meetings_page.rename_title', 'Rename meeting')}
            primary={{ label: t('meetings_page.save', 'Save'), onClick: () => { void save(); }, busy, disabled: !next }}>
            <label className={cx('flex flex-col gap-1.5 text-[var(--ui-text)]', TEXT_MD)}>
                {t('meetings_page.rename_label', 'Name')}
                <input
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }}
                    maxLength={200}
                    className={cx('h-[var(--ui-height-control)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]', FOCUS_RING)}
                />
            </label>
        </Dialog>
    );
}
