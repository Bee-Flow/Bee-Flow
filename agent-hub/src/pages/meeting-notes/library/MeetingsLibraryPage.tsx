import type React from 'react';
import { useState } from 'react';
import { Palette, Plus, Sparkles } from 'lucide-react';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import useTranslation from '@/hooks/useTranslation';
import PhoneHeader from '../PhoneHeader';
import NotesStylesDrawer from '../detail/NotesStylesDrawer';
import MeetingLibrary from './MeetingLibrary';
import UpcomingPanel from './UpcomingPanel';
import type { TagCount } from './PastToolbar';
import type { MeetingNote } from '../detail/meetingDetailTypes';

/**
 * Meetings (redesign 5.6): one list page with two tabs, Past and Upcoming.
 * "New meeting" opens the record / upload / import dialog; the header's menu
 * holds "Report across meetings" and "Notes styles". Opening a meeting goes to
 * its own page (MeetingDetail).
 */
type View = 'past' | 'upcoming';

interface MeetingsLibraryPageProps {
    meetings: MeetingNote[];
    loading: boolean;
    error: Error | null;
    onRetry: () => Promise<void> | void;
    currentUserId?: string | null;
    tags: TagCount[];
    onOpen: (id: string) => void;
    onNewMeeting: () => void;
    /** A notice for the whole page (a recording that went to another engine). */
    notice?: React.ReactNode;
}

export default function MeetingsLibraryPage({ meetings, loading, error, onRetry, currentUserId, tags, onOpen, onNewMeeting, notice }: MeetingsLibraryPageProps) {
    const { t } = useTranslation();
    const [view, setView] = useState<View>('past');
    const [reportMode, setReportMode] = useState(false);
    const [stylesOpen, setStylesOpen] = useState(false);
    const id = 'meetings';

    const header = (
        <PhoneHeader>
            <PageHeader
                className="min-w-0 flex-1"
                title={t('meetings_page.title', 'Meetings')}
                primary={<Button variant="primary" icon={Plus} onClick={onNewMeeting}>{t('meetings_page.new', 'New meeting')}</Button>}
                more={(
                    <Menu
                        label={t('meetings_page.more_list', 'More')}
                        items={[
                            ...(meetings.length > 1 ? [{ id: 'report', icon: Sparkles, label: t('meetings_page.report', 'Report across meetings'), onSelect: () => { setView('past'); setReportMode(true); } }] : []),
                            { id: 'styles', icon: Palette, label: t('meetings_page.styles_title', 'Notes styles'), onSelect: () => setStylesOpen(true) },
                        ]}
                    />
                )}
            />
        </PhoneHeader>
    );

    return (
        <>
            <LibraryPage header={<>{header}{notice}</>}>
                <Tabs<View>
                    idPrefix={id}
                    label={t('meetings_page.views', 'Past or upcoming meetings')}
                    value={view}
                    onChange={setView}
                    items={[
                        { id: 'past', label: t('meetings_page.past', 'Past') },
                        { id: 'upcoming', label: t('meetings_page.upcoming', 'Upcoming') },
                    ]}
                    className="mb-4"
                />
                <div role="tabpanel" id={tabPanelId(id, view)} aria-labelledby={tabId(id, view)}>
                    {view === 'past' ? (
                        <MeetingLibrary
                            meetings={meetings}
                            loading={loading}
                            error={error}
                            onRetry={onRetry}
                            currentUserId={currentUserId}
                            onOpen={onOpen}
                            onCapture={onNewMeeting}
                            tags={tags}
                            selectMode={reportMode}
                            onExitSelectMode={() => setReportMode(false)}
                        />
                    ) : (
                        <UpcomingPanel onOpenNote={onOpen} />
                    )}
                </div>
            </LibraryPage>
            {stylesOpen && <NotesStylesDrawer open onClose={() => setStylesOpen(false)} />}
        </>
    );
}
