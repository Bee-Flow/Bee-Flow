// More as a page (/app/apps): everything behind the More row, what this person opened last, and their account. It is
// the same list as the menu's panel (authedApp/morePlaces), so a tile never leads to an empty page. On a phone this
// page is what More opens.
import { CodeXml, LifeBuoy, Settings, Shield, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { usePublishedStudioApps, type AppDirectoryScope } from '@/api/queries/publishedStudioApps';
import { moreGroups, type MorePlace, type PinnableId } from '@/authedApp/morePlaces';
import { studioAppsApi } from '@/components/admin/Studio/AppStudio/studioAppsApi';
import { PinButton } from '@/components/shell/sidebar/MorePanel';
import useTranslation from '@/hooks/useTranslation';
import { AppCard } from '@/pages/apps/AppsHomePage/Directory';
import { recentApps, RECENTS_SHOWN } from '@/pages/apps/AppsHomePage';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';

const HEADING = 'm-0 mb-3 font-medium text-[var(--ui-text-muted)]';

interface TileProps {
    id: string;
    label: string;
    line?: string;
    Icon: LucideIcon;
    onOpen: () => void;
    /** The pin, beside the tile's own button. */
    action?: React.ReactNode;
}

function Tile({ id, label, line, Icon, onOpen, action }: TileProps) {
    return (
        <li className="group relative flex">
            <button
                type="button"
                onClick={onOpen}
                data-testid={`more-tile-${id}`}
                className={cx('flex w-full items-start gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] py-3.5 pl-4 pr-12 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
            >
                <span className="grid size-9 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                    <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <span className={cx('min-w-0 flex-1', line ? '' : 'self-center')}>
                    <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{label}</span>
                    {line && <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{line}</span>}
                </span>
            </button>
            {action && <span className="absolute right-3 top-3">{action}</span>}
        </li>
    );
}

function Section({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
    return (
        <section className="mb-8" aria-labelledby={`more-${id}`} data-testid={`more-section-${id}`}>
            <h2 id={`more-${id}`} className={cx(HEADING, TEXT_SM)}>{label}</h2>
            <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">{children}</ul>
        </section>
    );
}

/** What this person opened themselves, newest first; an app they can no longer open drops out. */
function RecentApps({ scope, enabled }: { scope?: AppDirectoryScope | null; enabled: boolean }) {
    const { t } = useTranslation();
    const directory = usePublishedStudioApps(studioAppsApi.listAccessible, scope, enabled);
    const recent = useMemo(() => recentApps(directory.data ?? [], RECENTS_SHOWN), [directory.data]);
    const [now] = useState(() => Date.now());
    if (recent.length === 0) return null;
    return (
        <section className="mb-8" data-testid="more-recent">
            <h2 className={cx(HEADING, TEXT_SM)}>{t('apps.recently_used', 'Recently used')}</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {recent.map((app) => <AppCard key={app.id} app={app} now={now} />)}
            </div>
        </section>
    );
}

interface MoreOverviewProps {
    /** What of More this person has (morePlaces), as the menu lists it. */
    places: readonly MorePlace[];
    pins: readonly PinnableId[];
    onTogglePin: (id: PinnableId) => void;
    scope?: AppDirectoryScope | null;
    /** Where Studio opens for them, or null. */
    studioPage: string | null;
    /** They may open the admin dashboard. */
    admin: boolean;
    onNavigate: (page: string) => void;
}

export default function MoreOverview({ places, pins, onTogglePin, scope, studioPage, admin, onNavigate }: MoreOverviewProps) {
    const { t } = useTranslation();
    const groups = moreGroups(t, places);
    const hasWork = groups.some((g) => g.id === 'work');
    return (
        <LibraryPage header={<PageHeader title={t('more_menu.title', 'More')} />}>
            <div data-testid="more-overview">
                {!hasWork && (
                    <p className={cx('m-0 mb-6 text-[var(--ui-text-muted)]', TEXT_MD)} data-testid="more-nothing-yet">
                        {t('more_menu.empty', 'When colleagues publish a form or an application for you, it appears here.')}
                    </p>
                )}
                <RecentApps scope={scope} enabled={places.some((p) => p.id === 'apps')} />
                {groups.map((group) => (
                    <Section key={group.id} id={group.id} label={group.label}>
                        {group.places.map((place) => (
                            <Tile key={place.id} id={place.id} label={place.label} line={place.line} Icon={place.Icon} onOpen={() => onNavigate(place.page)}
                                action={place.pinnable ? <PinButton t={t} place={place} pinned={pins.some((id) => id === place.id)} onToggle={onTogglePin} /> : undefined} />
                        ))}
                    </Section>
                ))}
                <Section id="account" label={t('more_menu.account', 'Your account')}>
                    <Tile id="settings" label={t('sidebar.settings', 'Settings')} line={t('more_menu.settings_line', 'Your profile, how Bee Flow looks, and your connections.')} Icon={Settings} onOpen={() => onNavigate('settings')} />
                    <Tile id="help" label={t('member_settings.help_title', 'Help')} line={t('more_menu.help_line', 'Guides, shortcuts and contact.')} Icon={LifeBuoy} onOpen={() => onNavigate('settings/help_support')} />
                    {studioPage && <Tile id="studio" label={t('studio.sidebar_link', 'Studio')} line={t('more_menu.studio_line', 'Build agents, automations, apps and forms.')} Icon={CodeXml} onOpen={() => onNavigate(studioPage)} />}
                    {admin && <Tile id="admin" label={t('sidebar.admin_dashboard', 'Admin dashboard')} line={t('more_menu.admin_line', 'People, security and settings of your organisation.')} Icon={Shield} onOpen={() => onNavigate('admin')} />}
                </Section>
            </div>
        </LibraryPage>
    );
}
