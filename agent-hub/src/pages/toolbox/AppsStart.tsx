// The Start page of the Apps side (/app/toolbox), as Studio has one (Tom, 2026-11-30): what this person opened
// last, one click away, and under it the sections of Apps, each with a line that says what it holds. The switch in
// the menu's header lands here.
import { AppWindow, ClipboardList, Globe, Mic, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { usePublishedStudioApps, type AppDirectoryScope } from '@/api/queries/publishedStudioApps';
import { studioAppsApi } from '@/components/admin/Studio/AppStudio/studioAppsApi';
import useTranslation from '@/hooks/useTranslation';
import { AppCard } from '@/pages/apps/AppsHomePage/Directory';
import { recentApps, RECENTS_SHOWN } from '@/pages/apps/AppsHomePage';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';

export type AppsStartSection = 'apps' | 'forms' | 'webpages' | 'meetings';

type Translate = (key: string, fallback?: string) => string;

const SECTION: Record<AppsStartSection, { Icon: LucideIcon; name: (t: Translate) => string; line: (t: Translate) => string }> = {
    apps: {
        Icon: AppWindow,
        name: (t) => t('toolbox.tab.apps', 'Applications'),
        line: (t) => t('toolbox.start.apps_line', 'Small tools built for your organisation.'),
    },
    forms: {
        Icon: ClipboardList,
        name: (t) => t('toolbox.tab.forms', 'Forms'),
        line: (t) => t('toolbox.start.forms_line', 'Forms to fill in, and what they set in motion.'),
    },
    webpages: {
        Icon: Globe,
        name: (t) => t('toolbox.tab.webpages', 'Webpages'),
        line: (t) => t('toolbox.start.webpages_line', 'Pages made with Bee, to open and to share.'),
    },
    meetings: {
        Icon: Mic,
        name: (t) => t('shell.places.meetings', 'Meetings'),
        line: (t) => t('toolbox.start.meetings_line', 'Record a meeting and get its notes.'),
    },
};

const HEADING = 'm-0 mb-3 font-medium text-[var(--ui-text-muted)]';

export default function AppsStart({ sections, scope, onNavigate }: {
    /** The sections this person has, in the menu's order. */
    sections: readonly AppsStartSection[];
    scope?: AppDirectoryScope | null;
    onNavigate: (page: string) => void;
}) {
    const { t } = useTranslation();
    const hasApps = sections.includes('apps');
    const directory = usePublishedStudioApps(studioAppsApi.listAccessible, scope, hasApps);
    // Only what this person opened themselves, newest first; an app they can no longer open drops out.
    const recent = useMemo(() => recentApps(directory.data ?? [], RECENTS_SHOWN), [directory.data]);
    const [now] = useState(() => Date.now());
    return (
        <LibraryPage header={<PageHeader title={t('toolbox.start.title', 'Start')} />}>
            <div data-testid="apps-start">
                {recent.length > 0 && (
                    <section className="mb-8" data-testid="apps-start-recent">
                        <h2 className={cx(HEADING, TEXT_SM)}>{t('apps.recently_used', 'Recently used')}</h2>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                            {recent.map((app) => <AppCard key={app.id} app={app} now={now} />)}
                        </div>
                    </section>
                )}
                <section>
                    <h2 className={cx(HEADING, TEXT_SM)}>{t('toolbox.start.sections', 'In Apps')}</h2>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {sections.map((key) => {
                            const { Icon, name, line } = SECTION[key];
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => onNavigate(key)}
                                    data-testid={`apps-start-${key}`}
                                    className={cx('flex items-start gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-4 py-3.5 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
                                >
                                    <span className="grid size-9 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                                        <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{name(t)}</span>
                                        <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{line(t)}</span>
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </section>
            </div>
        </LibraryPage>
    );
}
