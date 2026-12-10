import { Footprints, RotateCcw } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useOptionalNavigation } from '@/authedApp/NavigationContext';
import { TOUR_START_EVENT } from '@/components/onboarding/tourSteps';
import { useTranslation } from '@/hooks/useTranslation';
import { navigate, useLocation } from '@/router/history';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import AchievementsView from '../settings/learning/AchievementsView';
import CertificateDrawer from '../settings/learning/CertificateDrawer';
import CourseView from '../settings/learning/CourseView';
import ReviewView from '../settings/learning/ReviewView';
import { learningPath, learningTargetOf } from '../settings/learning/learningRoutes';
import type { LearningNavTarget } from '../settings/learning/learning.types';
import { LearnHome } from './LearnHome';
import { useLearningCenter } from './useLearningCenter';
import type { LearnPageProps } from './learnPage.types';

/**
 * The Learning Center, a page of its own at /app/learn: the product's header, its three parts as tabs (each at an
 * address of its own, settings/learning/learningRoutes), and a course as a page under it.
 *
 *   overview      the home: continue, your role, first steps, examples, and every course with a search
 *   <course>      a course with its lessons as a table
 *   review        what is due and the two lists behind it
 *   achievements  level line, badges as rows, certificates with what is missing
 *
 * The state lives in useLearningCenter; a lesson opens in the player (LessonPlayerHost), "beside the app" when asked.
 */
type LearningView = 'overview' | 'review' | 'achievements';
const TAB_VIEWS: readonly LearningView[] = ['overview', 'review', 'achievements'];

export default function LearnPage({ user }: LearnPageProps) {
    const { t, locale } = useTranslation();
    const { pathname } = useLocation();
    const nav = useMemo(() => learningTargetOf(pathname), [pathname]);
    const s = useLearningCenter(user, { achievementsOnScreen: nav.view === 'achievements' });
    const navigation = useOptionalNavigation();
    const goto = useCallback((next: LearningNavTarget) => navigate(learningPath(next), { state: { page: 'settings' } }), []);
    const openCourse = useCallback((courseId: string) => goto({ view: 'course', courseId }), [goto]);
    const goToApp = useCallback((path: string) => (navigation?.navigateToPage ? navigation.navigateToPage(path) : navigate(path)), [navigation]);
    const title = t('more_menu.learning', 'Learning Center');

    if (s.courses.length === 0) {
        return (
            <LibraryPage header={<PageHeader title={title} />}>
                <p className="m-0 text-sm text-[var(--ui-text-muted)]" data-testid="learning-empty">
                    {t('settings.learning_empty', 'No lessons available for your account yet.')}
                </p>
            </LibraryPage>
        );
    }

    const certificate = s.certModal && (
        <CertificateDrawer cert={s.certModal} busy={s.busyCertId === s.certModal.certificateId}
            onTogglePublic={s.onTogglePublic} onClose={() => s.setCertModal(null)} t={t} />
    );

    const courseNav = nav.view === 'course' ? s.courses.find((c) => c.id === nav.courseId) : null;
    if (courseNav) {
        return (
            <div className="h-full" data-testid="learning-center">
                <CourseView
                    t={t} locale={locale} course={courseNav} lessons={s.lessonsOf(courseNav)}
                    progressMap={s.progressMap} completedMap={s.completedMap} masteredMap={s.masteredMap}
                    locked={s.isLocked(courseNav)} lockedReason={s.lockedReasonFor(courseNav)}
                    practiceableIds={s.practiceIds} reviewBuilding={s.reviewBuilding}
                    onBack={() => goto({ view: 'overview' })}
                    onStartLesson={(lessonId: string, opts?: { layout: string }) => s.startLesson(lessonId, courseNav.id, opts)}
                    onPractice={s.startPractice}
                />
                {certificate}
            </div>
        );
    }

    const view: LearningView = TAB_VIEWS.find((v) => v === nav.view) ?? 'overview';
    const tabs = [
        { id: 'overview' as const, label: t('learn.rail.overview', 'Overview') },
        { id: 'review' as const, label: t('learn.rail.review', 'Review'), count: s.reviewDue.due ? s.reviewDue.mistakes + s.reviewDue.staleLessons : null },
        { id: 'achievements' as const, label: t('learn.rail.achievements', 'Achievements') },
    ];
    const takeTour = () => window.dispatchEvent(new CustomEvent(TOUR_START_EVENT, { detail: { returnTo: 'settings/learning' } }));

    return (
        <div className="h-full" data-testid="learning-center">
            <LibraryPage
                // A new part starts at the top.
                key={view}
                header={(
                    <PageHeader
                        title={title}
                        secondary={<Button size="sm" icon={Footprints} onClick={takeTour} title={t('settings.learning_take_tour', 'Replay the welcome tour')}>{t('learn.tour_button', 'Tour')}</Button>}
                        more={<Menu items={[{ id: 'reset', label: t('settings.learning_reset', 'Reset progress'), icon: RotateCcw, onSelect: s.onReset, disabled: !s.anyProgress }]} />}
                    />
                )}
                tabs={<Tabs items={tabs} value={view} onChange={(id) => goto({ view: id })} label={title} idPrefix="learning" />}
            >
                <div role="tabpanel" id={tabPanelId('learning', view)} aria-labelledby={tabId('learning', view)}>
                    {view === 'review' && (
                        <ReviewView t={t} locale={locale} progressMap={s.progressMap} reviewDue={s.reviewDue} reviewBuilding={s.reviewBuilding}
                            practiceableIds={s.practiceIds} onStartReview={s.startReview} onPractice={s.startPractice} onOpenLesson={s.openLesson} />
                    )}
                    {view === 'achievements' && (
                        <AchievementsView t={t} locale={locale} courses={s.courses} lessonsOf={s.lessonsOf}
                            completedMap={s.completedMap} masteredMap={s.masteredMap} isLocked={s.isLocked} isComplete={s.isComplete} lockedReasonFor={s.lockedReasonFor}
                            earnedBadges={s.earnedBadges} certificates={s.certificates} levelInfo={s.levelInfo} busyCertId={s.busyCertId}
                            onEarnCert={s.onEarnCert} onViewCert={s.setCertModal} onOpenCourse={openCourse} capstoneChecks={s.capstoneChecks} />
                    )}
                    {view === 'overview' && <LearnHome user={user} s={s} onOpenCourse={openCourse} navigate={goToApp} />}
                </div>
            </LibraryPage>
            {certificate}
        </div>
    );
}
