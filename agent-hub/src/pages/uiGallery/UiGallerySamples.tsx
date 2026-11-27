import type React from 'react';
import { useState } from 'react';
import { Copy, FileText, Inbox, Mic, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Dialog } from '@/ui/Dialog';
import { Drawer } from '@/ui/Drawer';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { IconButton } from '@/ui/IconButton';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Skeleton } from '@/ui/Skeleton';
import { StatusPill } from '@/ui/StatusPill';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { Tag } from '@/ui/Tag';
import { Toast } from '@/ui/Toast';
import { Tooltip } from '@/ui/Tooltip';

/**
 * Every building block of src/ui/ in one column, with the states that
 * matter (busy, selected, disabled, empty, loading). The gallery page draws
 * this column once per look (Light, Dark, High contrast).
 */

function Sample({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="flex flex-col gap-3 border-t border-[var(--ui-border)] pt-6">
            <h3 className="text-[length:var(--ui-text-md)] font-semibold leading-[var(--ui-leading-md)] text-[var(--ui-text)]">{title}</h3>
            {children}
        </section>
    );
}

type T = ReturnType<typeof useTranslation>['t'];

function SampleMenu({ onDelete }: { onDelete?: () => void }) {
    const { t } = useTranslation();
    return (
        <Menu items={[
            { id: 'rename', label: t('ui_kit.gallery.rename', 'Rename'), icon: Pencil, onSelect: () => {} },
            { id: 'copy', label: t('ui_kit.gallery.duplicate', 'Duplicate'), icon: Copy, onSelect: () => {} },
            { id: 'delete', label: t('ui_kit.gallery.delete', 'Delete'), icon: Trash2, danger: true, onSelect: () => onDelete?.() },
        ]}
        />
    );
}

function ButtonsSample({ t }: { t: T }) {
    return (
        <Sample title={t('ui_kit.gallery.buttons', 'Buttons')}>
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" icon={Plus}>{t('ui_kit.gallery.new_project', 'New project')}</Button>
                <Button>{t('ui_kit.gallery.share', 'Share')}</Button>
                <Button variant="ghost">{t('ui_kit.cancel', 'Cancel')}</Button>
                <Button variant="danger">{t('ui_kit.gallery.delete', 'Delete')}</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" busy>{t('ui_kit.gallery.saving', 'Saving')}</Button>
                <Button disabled>{t('ui_kit.gallery.share', 'Share')}</Button>
                <Button size="sm">{t('ui_kit.gallery.small', 'Small')}</Button>
                <IconButton icon={Search} label={t('ui_kit.gallery.search', 'Search')} />
                <IconButton icon={Mic} label={t('ui_kit.gallery.microphone', 'Microphone')} pressed />
                <IconButton icon={X} label={t('ui_kit.close', 'Close')} />
            </div>
        </Sample>
    );
}

function NavigationSample({ t, idPrefix }: { t: T; idPrefix: string }) {
    const [tab, setTab] = useState<'overview' | 'tasks' | 'documents'>('overview');
    const [view, setView] = useState<'list' | 'board'>('list');
    return (
        <Sample title={t('ui_kit.gallery.tabs', 'Tabs and segmented control')}>
            <Tabs
                idPrefix={idPrefix}
                label={t('ui_kit.gallery.project_sections', 'Project sections')}
                value={tab}
                onChange={setTab}
                items={[
                    { id: 'overview', label: t('ui_kit.gallery.overview', 'Overview') },
                    { id: 'tasks', label: t('ui_kit.gallery.tasks', 'Tasks') },
                    { id: 'documents', label: t('ui_kit.gallery.documents', 'Documents') },
                ]}
            />
            <div role="tabpanel" id={tabPanelId(idPrefix, tab)} aria-labelledby={tabId(idPrefix, tab)}>
                <SegmentedControl
                    label={t('ui_kit.gallery.view', 'View')}
                    value={view}
                    onChange={setView}
                    options={[{ id: 'list', label: t('ui_kit.gallery.list', 'List') }, { id: 'board', label: t('ui_kit.gallery.board', 'Board') }]}
                />
            </div>
        </Sample>
    );
}

function ChipsSample({ t }: { t: T }) {
    const [mine, setMine] = useState(true);
    const [shared, setShared] = useState(false);
    return (
        <Sample title={t('ui_kit.gallery.chips', 'Filter chips, tags and status')}>
            <div className="flex flex-wrap items-center gap-2">
                <FilterChip label={t('ui_kit.gallery.mine', 'Mine')} selected={mine} onChange={setMine} />
                <FilterChip label={t('ui_kit.gallery.shared_with_me', 'Shared with me')} selected={shared} onChange={setShared} />
                <Tag label={t('ui_kit.gallery.tag_client', 'client')} />
                <Tag label={t('ui_kit.gallery.tag_move', 'office move')} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <StatusPill status="running" detail={t('ui_kit.gallery.transcribing', 'Transcribing, about 3 min left')} />
                <StatusPill status="waiting" />
                <StatusPill status="done" />
                <StatusPill status="failed" />
                <StatusPill status="paused" />
                <StatusPill status="draft" />
            </div>
        </Sample>
    );
}

function RowsAndCardsSample({ t }: { t: T }) {
    const [picked, setPicked] = useState('quote');
    return (
        <>
            <Sample title={t('ui_kit.gallery.rows', 'List rows')}>
                <div className="flex flex-col">
                    <ListRow icon={FileText} title={t('ui_kit.gallery.row_quote', 'Quote for the new office')} meta={t('ui_kit.gallery.row_quote_meta', 'Document · Office move · 12 Nov')} trailing={<StatusPill status="draft" />} menu={<SampleMenu />} onOpen={() => {}} />
                    <ListRow icon={Mic} title={t('ui_kit.gallery.row_meeting', 'Weekly team meeting')} meta={t('ui_kit.gallery.row_meeting_meta', 'Meeting · Private · Today')} trailing={<StatusPill status="running" />} selected onOpen={() => {}} />
                    <ListRow icon={FileText} title={t('ui_kit.gallery.row_notes', 'Notes from the client call')} onOpen={() => {}} />
                </div>
            </Sample>
            <Sample title={t('ui_kit.gallery.cards', 'Cards')}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Card title={t('ui_kit.gallery.card_quote', 'Quote')} description={t('ui_kit.gallery.card_quote_hint', 'A quote with your prices and terms.')} selected={picked === 'quote'} onSelect={() => setPicked('quote')} footer={<Tag label={t('ui_kit.gallery.tag_client', 'client')} />} />
                    <Card title={t('ui_kit.gallery.card_letter', 'Letter')} description={t('ui_kit.gallery.card_letter_hint', 'A letter on your letterhead.')} tone="tinted" selected={picked === 'letter'} onSelect={() => setPicked('letter')} />
                </div>
            </Sample>
        </>
    );
}

function StatesSample({ t }: { t: T }) {
    return (
        <Sample title={t('ui_kit.gallery.states', 'Empty, loading and messages')}>
            <EmptyState
                icon={Inbox}
                message={t('ui_kit.gallery.empty_message', 'Assignments you give Bee appear here.')}
                example={t('ui_kit.gallery.empty_example', 'For example: every Monday, summarise last week\'s meetings.')}
                action={<Button variant="primary" icon={Plus}>{t('ui_kit.gallery.new_assignment', 'New assignment')}</Button>}
            />
            <Skeleton count={2} />
            <Skeleton variant="paragraph" count={3} />
            <Banner tone="warning" message={t('ui_kit.gallery.banner_calendar', 'Your calendar is not connected.')} action={<Button size="sm">{t('ui_kit.gallery.connect', 'Connect')}</Button>} />
            <Banner tone="info" message={t('ui_kit.gallery.banner_readonly', 'You can read this project. Only editors can change it.')} onDismiss={() => {}} />
            <Toast placement="inline" message={t('ui_kit.gallery.toast_moved', 'Meeting moved to Office move')} action={{ label: t('ui_kit.gallery.undo', 'Undo'), onClick: () => {} }} onDismiss={() => {}} />
        </Sample>
    );
}

function OverlaysSample({ t }: { t: T }) {
    const [dialogOpen, setDialogOpen] = useState(false);
    const [drawerOpen, setDrawerOpen] = useState(false);
    return (
        <Sample title={t('ui_kit.gallery.overlays', 'Dialog, drawer, menu and tooltip')}>
            <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => setDialogOpen(true)}>{t('ui_kit.gallery.open_dialog', 'Open dialog')}</Button>
                <Button onClick={() => setDrawerOpen(true)}>{t('ui_kit.gallery.open_drawer', 'Open drawer')}</Button>
                <SampleMenu onDelete={() => setDialogOpen(true)} />
                <Tooltip content={t('ui_kit.gallery.tooltip_text', 'Shared with 4 people')}>
                    <Button variant="ghost">{t('ui_kit.gallery.hover_me', 'Hover or focus me')}</Button>
                </Tooltip>
            </div>
            <Dialog
                open={dialogOpen}
                onClose={() => setDialogOpen(false)}
                title={t('ui_kit.gallery.dialog_title', 'Delete this meeting?')}
                description={t('ui_kit.gallery.dialog_body', 'The recording and the notes are removed for everyone.')}
                primary={{ label: t('ui_kit.gallery.delete', 'Delete'), tone: 'danger', onClick: () => setDialogOpen(false) }}
            />
            <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title={t('ui_kit.gallery.drawer_title', 'Sources')}>
                <ListRow icon={FileText} title={t('ui_kit.gallery.row_quote', 'Quote for the new office')} meta={t('ui_kit.gallery.row_quote_meta', 'Document · Office move · 12 Nov')} onOpen={() => {}} />
            </Drawer>
        </Sample>
    );
}

export function UiGallerySamples({ idPrefix }: { idPrefix: string }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-6">
            <ButtonsSample t={t} />
            <NavigationSample t={t} idPrefix={idPrefix} />
            <ChipsSample t={t} />
            <RowsAndCardsSample t={t} />
            <StatesSample t={t} />
            <OverlaysSample t={t} />
        </div>
    );
}
