import { Footprints, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { readLearningPath, saveLearningPath } from '../../api/learningPath';
import { orderCoursesForPath } from '../../components/onboarding/learningPaths';
import { issueCertificate } from '../../api/achievements';
import { useAchievementsQuery, useLearnerSettingsQuery, useLearningCatalogQuery } from '../../api/queries/learningCenter';
import { getActionCheck, runActionCheck, applicableCriteria } from '../../components/onboarding/actionChecks';
import { PathChip } from './learning/PathChip';
import OverviewView from './learning/OverviewView';
import CourseView from './learning/CourseView';
import AchievementsView from './learning/AchievementsView';
import ReviewView from './learning/ReviewView';
import CertificateDrawer from './learning/CertificateDrawer';
import { splitCapstone, nextLessonIn, CAPSTONE_CHECK_ID } from './learning/curriculum';
import { learningPath, learningTargetOf } from './learning/learningRoutes';
import { useLessonFeatures } from '../../components/onboarding/useLessonFeatures';
import {
    resolveCourses,
    courseLessons,
    isCourseComplete,
    completedCourseIds,
    courseLocked,
    earnedBadgesFromProgress,
    xpFromProgress,
    getCourse,
    getCertificate,
    applyServerCatalog,
    catalogVersion,
} from '../../components/onboarding/courses';
import {
    readLearningProgress,
    lessonEntryComplete,
    lessonEntryMastered,
    resetLearningProgress,
} from '../../components/onboarding/learningProgress';
import {
    LESSON_COMPLETE_EVENT,
    LESSON_PLAYER_OPEN_EVENT,
    registerServerLessons,
    registerEphemeralLesson,
    getLesson, lessonVisible,
} from '../../components/onboarding/lessons';
import { generatePractice } from '../../api/practiceClient';
import {
    countReviewDue,
    buildReviewSession,
    lessonPracticeSteps,
    practiceItemToQuizStep,
    PRACTICE_LESSON_IDS,
    REVIEW_SESSION_SIZE,
} from '../../components/onboarding/reviewEngine';
import { TOUR_START_EVENT } from '../../components/onboarding/tourSteps';
import { navigate, useLocation } from '../../router/history';
import { Button } from '../../ui/Button';
import { FilterChip } from '../../ui/FilterChip';
import { SearchField } from '../../ui/fields';
import { Menu } from '../../ui/Menu';
import { PageHeader } from '../../ui/PageHeader';
import { LibraryPage } from '../../ui/PageTemplates';
import { Tabs, tabId, tabPanelId } from '../../ui/Tabs';
import { useTranslation } from '../../hooks/useTranslation';
import type { ProgressMap, Course, PracticeItem, ServerCatalog, ServerLessonDoc } from '../../api/lessons.types';
import type { LocaleCoverage } from '../../components/admin/product-website/shell/LocaleMenu';
import type { LearningNavTarget } from './learning/learning.types';
import type { CertificateRecord, LearningCenterSectionProps } from './LearningCenterSection.types';
import { logger } from '../../utils/logger';
/**
 * The Learning Center: a page of its own with the product's header, its three parts as tabs, and a course as a page
 * under it (an address each, learning/learningRoutes).
 *
 *   overview      one hero with two actions (continue + review), the curriculum map, and a search over it
 *   <course>      a course with its lessons as a table
 *   review        what is due and the two lists behind it
 *   achievements  level line, badges as rows, certificates with what is missing
 *
 * Progress is server-authoritative and mirrored locally; the catalog can be overlaid by the server, certificates come
 * from the achievements endpoint and sessions from the review engine. A lesson can be opened "beside the app" straight
 * from the hero and the table (LESSON_PLAYER_OPEN_EVENT carries a `layout`).
 */

function computeCompletedMap(progressMap: ProgressMap) {
    const map: Record<string, boolean> = {};
    Object.keys(progressMap || {}).forEach((id) => { if (lessonEntryComplete(progressMap[id])) map[id] = true; });
    return map;
}
function computeMasteredMap(progressMap: ProgressMap) {
    const map: Record<string, boolean> = {};
    Object.keys(progressMap || {}).forEach((id) => { if (lessonEntryMastered(progressMap[id])) map[id] = true; });
    return map;
}
// How long we wait for AI practice items before starting a review without them.
const PRACTICE_SOFT_TIMEOUT_MS = 4000;

/** Lays the server catalog (structure, org courses) over the bundled one; what the screen reads of it comes back. */
function overlayServerCatalog(serverCatalog: ServerCatalog) {
    const orgLessons = (serverCatalog.courses || [])
        .filter((c) => Array.isArray(c.lessons))
        .flatMap((c) => c.lessons as ServerLessonDoc[]);
    if (orgLessons.length) registerServerLessons(orgLessons);
    applyServerCatalog(serverCatalog);
    return {
        practiceLessonIds: Array.isArray(serverCatalog.practiceLessonIds) ? serverCatalog.practiceLessonIds : [],
        version: catalogVersion(),
    };
}

interface CertificateRow { certificateId: string; title: string; level: string; eligible: boolean; issued: boolean; isPublic: boolean; progress: LocaleCoverage; courseIds: string[] }
interface AchievementsRead { certificates?: Omit<CertificateRow, 'courseIds'>[]; badges?: never[] }
const NO_BADGES: never[] = [];

type LearningView = 'overview' | 'review' | 'achievements';
const TAB_VIEWS: readonly LearningView[] = ['overview', 'review', 'achievements'];

export default function LearningCenterSection({ user }: LearningCenterSectionProps) {
    const { t, locale } = useTranslation();
    const hasFeature = useLessonFeatures(user);
    const [completedMap, setCompletedMap] = useState<Record<string, boolean>>({});
    const [masteredMap, setMasteredMap] = useState<Record<string, boolean>>({});
    const [progressMap, setProgressMap] = useState<ProgressMap>({});
    const [certModal, setCertModal] = useState<CertificateRecord | null>(null);
    const [busyCertId, setBusyCertId] = useState<string | null>(null);
    const [bundledVersion] = useState(() => catalogVersion());
    const [path, setPath] = useState(() => readLearningPath(user));
    const [reviewBuilding, setReviewBuilding] = useState(false);
    const [bundledPracticeIds] = useState(() => new Set(PRACTICE_LESSON_IDS));
    const { pathname } = useLocation();
    const nav = useMemo(() => learningTargetOf(pathname), [pathname]);
    const [query, setQuery] = useState('');
    const [onlyAvailable, setOnlyAvailable] = useState(false);
    const reviewBusyRef = useRef(false);
    // Server catalog overlay (structure + org courses + practiceable ids).
    const serverCatalog = useLearningCatalogQuery(overlayServerCatalog).data;
    const catVersion = serverCatalog?.version ?? bundledVersion;
    const practiceIds = useMemo(
        () => (serverCatalog?.practiceLessonIds.length ? new Set(serverCatalog.practiceLessonIds) : bundledPracticeIds),
        [serverCatalog, bundledPracticeIds],
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- catVersion invalidates the module-level catalog
    const visibleCourses = useMemo(() => resolveCourses(user, { hasFeature }), [user, hasFeature, catVersion]);
    const courses = useMemo(() => orderCoursesForPath(visibleCourses, path), [visibleCourses, path]);
    const lessonsOf = useCallback((course: Course | null) => courseLessons(course, user, hasFeature), [user, hasFeature]);

    const achievements = useAchievementsQuery<AchievementsRead>(user?.id);
    const { refetch: refetchAchievements } = achievements;
    const loadAchievements = useCallback(async () => { await refetchAchievements(); }, [refetchAchievements]);
    // The panel says what is still missing per certificate: the courses
    // of its track, resolved from the client catalog.
    const certificates = useMemo<CertificateRow[]>(() => (achievements.data?.certificates || []).map((c) => {
        const def = getCertificate(c.certificateId);
        const courseIds = def?.track ? resolveCourses(user, { hasFeature }).filter((x) => x.track === def.track).map((x) => x.id) : [];
        return { ...c, courseIds };
    }), [achievements.data, user, hasFeature]);
    const earnedBadges = Array.isArray(achievements.data?.badges) ? achievements.data.badges : NO_BADGES;

    const refreshLocalProgress = useCallback(() => {
        const progress = readLearningProgress(user);
        setProgressMap(progress);
        setCompletedMap(computeCompletedMap(progress));
        setMasteredMap(computeMasteredMap(progress));
    }, [user]);
    // Seed from the local mirror, then hydrate from the server (authoritative).
    // Once per user id: the seed and the mirror read the current user.
    const seedFromLocal = useEffectEvent(() => refreshLocalProgress());
    useEffect(() => { seedFromLocal(); }, [user?.id]);
    // The server's copy replaces the seed once, when it arrives.
    const serverSettings = useLearnerSettingsQuery(user).data;
    const serverPath = typeof serverSettings?.learningPath === 'string' && serverSettings.learningPath ? serverSettings.learningPath : null;
    const [hydratedFrom, setHydratedFrom] = useState<typeof serverSettings>(undefined);
    if (serverSettings && serverSettings !== hydratedFrom) {
        setHydratedFrom(serverSettings);
        setProgressMap(serverSettings.learningProgress || {});
        setCompletedMap(computeCompletedMap(serverSettings.learningProgress || {}));
        setMasteredMap(computeMasteredMap(serverSettings.learningProgress || {}));
        if (serverPath) setPath(serverPath);
    }

    useEffect(() => {
        const onDone = () => { refreshLocalProgress(); loadAchievements(); };
        window.addEventListener(LESSON_COMPLETE_EVENT, onDone);
        return () => window.removeEventListener(LESSON_COMPLETE_EVENT, onDone);
    }, [refreshLocalProgress, loadAchievements]);
    /* eslint-disable react-hooks/exhaustive-deps -- catVersion invalidates the module-level catalog */
    const doneCourseIds = useMemo(() => completedCourseIds(completedMap, user, hasFeature), [completedMap, user, hasFeature, catVersion]);
    const earnedBadgeIds = useMemo(
        () => new Set(earnedBadgesFromProgress(completedMap, user, hasFeature).map((b) => b.id)),
        [completedMap, user, hasFeature, catVersion],
    );
    const levelInfo = useMemo(() => xpFromProgress(completedMap, user, hasFeature, masteredMap), [completedMap, masteredMap, user, hasFeature, catVersion]);
    /* eslint-enable react-hooks/exhaustive-deps */

    const visibleLesson = useCallback((id: string) => {
        const lesson = getLesson(id);
        return lessonVisible(lesson, user, hasFeature) ? lesson : undefined;
    }, [user, hasFeature]);
    const reviewDue = useMemo(() => countReviewDue(progressMap, visibleLesson), [progressMap, visibleLesson]);
    const isLocked = useCallback((course: Course | null) => courseLocked(course, doneCourseIds), [doneCourseIds]);
    const isComplete = useCallback((course: Course | null) => isCourseComplete(course, completedMap, user, hasFeature), [completedMap, user, hasFeature]);
    const lockedReasonFor = useCallback((course: Course) => {
        const blocker = (course.prereqCourseIds || []).map(getCourse).find((c) => c && !doneCourseIds.includes(c.id));
        return blocker ? t('learn.course.locked_reason', 'Complete {course} first').replace('{course}', t(blocker.titleKey, blocker.titleFallback)) : '';
    }, [doneCourseIds, t]);

    const startLesson = useCallback((lessonId: string, courseId: string | null, opts: { layout?: string } = {}) => {
        window.dispatchEvent(new CustomEvent(LESSON_PLAYER_OPEN_EVENT, { detail: { lessonId, courseId, layout: opts.layout || null } }));
    }, []);

    /* ── Review & practice sessions ──────────────────────────────────────── */

    const fetchPracticeItems = useCallback(async (lessonIds: string[], count: number) => {
        const wanted = lessonIds.filter((id) => practiceIds.has(id));
        if (!wanted.length || count <= 0) return { items: [], practiceId: null };
        const result = await Promise.race([
            generatePractice({ lessonIds: wanted, count, locale }),
            new Promise<null>((resolve) => { setTimeout(() => resolve(null), PRACTICE_SOFT_TIMEOUT_MS); }),
        ]);
        return result?.items?.length ? { items: result.items, practiceId: result.practiceId } : { items: [], practiceId: null };
    }, [practiceIds, locale]);

    const startReview = useCallback(async () => {
        if (reviewBusyRef.current) return;
        reviewBusyRef.current = true;
        setReviewBuilding(true);
        try {
            const progress = readLearningProgress(user);
            const dry = buildReviewSession({ progressMap: progress, getLessonFn: visibleLesson });
            const room = Math.max(0, REVIEW_SESSION_SIZE - dry.steps.length);
            const { items, practiceId } = await fetchPracticeItems(dry.sourceLessonIds, Math.min(room || 2, 3));
            const { steps } = buildReviewSession({ progressMap: progress, getLessonFn: visibleLesson, practiceItems: items, practiceId });
            if (!steps.length) return;
            const id = registerEphemeralLesson({
                titleFallback: t('learn.review.session_title', 'Review session'),
                icon: '🧠', kind: 'review', steps,
            });
            startLesson(id, null);
        } finally {
            reviewBusyRef.current = false;
            setReviewBuilding(false);
        }
    }, [user, fetchPracticeItems, startLesson, t, visibleLesson]);

    const startPractice = useCallback(async (lessonId: string) => {
        if (reviewBusyRef.current) return;
        reviewBusyRef.current = true;
        setReviewBuilding(true);
        try {
            const lesson = visibleLesson(lessonId);
            if (!lesson) return;
            const { items, practiceId } = await fetchPracticeItems([lessonId], 3);
            const steps = items.length
                ? items.map((item: PracticeItem) => practiceItemToQuizStep(item, practiceId))
                : lessonPracticeSteps(lesson);
            if (!steps.length) return;
            const id = registerEphemeralLesson({
                titleFallback: t('learn.practice.session_title', 'Practice: {lesson}').replace('{lesson}', t(lesson.titleKey, lesson.titleFallback)),
                icon: '✨', kind: 'review', steps,
            });
            startLesson(id, null);
        } finally {
            reviewBusyRef.current = false;
            setReviewBuilding(false);
        }
    }, [fetchPracticeItems, startLesson, t, visibleLesson]);

    /* ── Path, reset, certificates ───────────────────────────────────────── */

    const onPickPath = useCallback(async (pathId: string) => {
        setPath(pathId);
        try { await saveLearningPath(user, pathId); } catch (err) { logger.debug('mirrored locally', err); }
    }, [user]);

    const onReset = useCallback(async () => {
        setCompletedMap({});
        setMasteredMap({});
        setProgressMap({});
        try { await resetLearningProgress(user); } catch (err) { logger.debug('best-effort', err); }
        loadAchievements();
    }, [user, loadAchievements]);

    const onEarnCert = useCallback(async (cert: { certificateId: string }) => {
        setBusyCertId(cert.certificateId);
        try {
            const issued = await issueCertificate(cert.certificateId, { makePublic: false });
            setCertModal(issued);
            await loadAchievements();
        } catch (err) { logger.debug('surfaced by the disabled state; user can retry', err); }
        finally { setBusyCertId(null); }
    }, [loadAchievements]);

    const onViewCert = useCallback((cert: CertificateRecord) => setCertModal(cert), []);

    const onTogglePublic = useCallback(async (makePublic: boolean) => {
        if (!certModal) return;
        setBusyCertId(certModal.certificateId);
        try {
            const updated = await issueCertificate(certModal.certificateId, { makePublic });
            setCertModal(updated);
            await loadAchievements();
        } catch (err) { logger.debug('keep current modal state', err); }
        finally { setBusyCertId(null); }
    }, [certModal, loadAchievements]);

    /* ── Derived for the screens ─────────────────────────────────────────── */

    // "Continue where you left off" — the first not-complete lesson in the first
    // unlocked, incomplete course, in PATH order.
    const continueTarget = useMemo(() => {
        for (const course of courses) {
            if (isLocked(course) || isComplete(course)) continue;
            const lessons = lessonsOf(course);
            const next = nextLessonIn(lessons, completedMap);
            if (next) return { course, lesson: next.lesson, index: next.index, total: lessons.length };
        }
        return null;
    }, [courses, isLocked, isComplete, lessonsOf, completedMap]);

    const { capstone: capstoneCourse, rest: nonCapstone } = useMemo(() => splitCapstone(courses), [courses]);

    // The capstone's live checks, for the achievements table ("1/4 checks").
    const [capstoneChecks, setCapstoneChecks] = useState<{ done: number; total: number; } | null>(null);
    useEffect(() => {
        if (nav.view !== 'achievements' || !capstoneCourse) return undefined;
        let cancelled = false;
        (async () => {
            const check = getActionCheck(CAPSTONE_CHECK_ID);
            const ctx = { user, hasFeature };
            const criteria = applicableCriteria(check, ctx);
            const r = await runActionCheck(CAPSTONE_CHECK_ID, ctx);
            if (cancelled) return;
            const passed = criteria.filter((c) => r.passes?.[c.id]).length;
            setCapstoneChecks({ done: (isComplete(capstoneCourse) ? criteria.length : passed) + (nonCapstone.every(isComplete) ? 1 : 0), total: criteria.length + 1 });
        })();
        return () => { cancelled = true; };
    }, [nav.view, capstoneCourse, user, hasFeature, isComplete, nonCapstone]);

    const anyProgress = Object.keys(completedMap).length > 0;
    const goto = useCallback((next: LearningNavTarget) => navigate(learningPath(next), { state: { page: 'settings' } }), []);
    const openCourse = useCallback((courseId: string) => goto({ view: 'course', courseId }), [goto]);
    const openLesson = useCallback((lessonId: string) => {
        const course = courses.find((c) => lessonsOf(c).some((l) => l.id === lessonId)) || null;
        startLesson(lessonId, course?.id || null);
    }, [courses, lessonsOf, startLesson]);

    const courseNav = nav.view === 'course' ? courses.find((c) => c.id === nav.courseId) : null;

    if (courses.length === 0) {
        return (
            <LibraryPage header={<PageHeader title={t('more_menu.learning', 'Learning Center')} />}>
                <p className="m-0 text-sm text-[var(--ui-text-muted)]" data-testid="learning-empty">
                    {t('settings.learning_empty', 'No lessons available for your account yet.')}
                </p>
            </LibraryPage>
        );
    }

    const certificate = certModal && (
        <CertificateDrawer cert={certModal} busy={busyCertId === certModal.certificateId}
            onTogglePublic={onTogglePublic} onClose={() => setCertModal(null)} t={t} />
    );

    if (courseNav) {
        return (
            <div className="h-full" data-testid="learning-center">
                <CourseView
                    t={t} locale={locale} course={courseNav} lessons={lessonsOf(courseNav)}
                    progressMap={progressMap} completedMap={completedMap} masteredMap={masteredMap}
                    locked={isLocked(courseNav)} lockedReason={lockedReasonFor(courseNav)}
                    practiceableIds={practiceIds} reviewBuilding={reviewBuilding}
                    onBack={() => goto({ view: 'overview' })}
                    onStartLesson={(lessonId: string, opts?: { layout: string }) => startLesson(lessonId, courseNav.id, opts)}
                    onPractice={startPractice}
                />
                {certificate}
            </div>
        );
    }

    const view: LearningView = TAB_VIEWS.find((v) => v === nav.view) ?? 'overview';
    const tabs = [
        { id: 'overview' as const, label: t('learn.rail.overview', 'Overview') },
        { id: 'review' as const, label: t('learn.rail.review', 'Review'), count: reviewDue.due ? reviewDue.mistakes + reviewDue.staleLessons : null },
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
                        title={t('more_menu.learning', 'Learning Center')}
                        secondary={<Button size="sm" icon={Footprints} onClick={takeTour} title={t('settings.learning_take_tour', 'Replay the welcome tour')}>{t('learn.tour_button', 'Tour')}</Button>}
                        more={<Menu items={[{ id: 'reset', label: t('settings.learning_reset', 'Reset progress'), icon: RotateCcw, onSelect: onReset, disabled: !anyProgress }]} />}
                    />
                )}
                tabs={<Tabs items={tabs} value={view} onChange={(id) => goto({ view: id })} label={t('more_menu.learning', 'Learning Center')} idPrefix="learning" />}
                toolbar={view === 'overview' ? (
                    <>
                        <SearchField value={query} onChange={setQuery} label={t('learn.rail.search', 'Search lesson, course or badge…')} wrapperClassName="w-72" />
                        <FilterChip label={t('learn.rail.filter_available', 'Available')} selected={onlyAvailable} onChange={setOnlyAvailable} />
                        <span className="ml-auto"><PathChip t={t} path={path === 'skipped' ? null : path} onPick={onPickPath} /></span>
                    </>
                ) : undefined}
            >
                <div role="tabpanel" id={tabPanelId('learning', view)} aria-labelledby={tabId('learning', view)}>
                    {view === 'review' && (
                        <ReviewView t={t} locale={locale} progressMap={progressMap} reviewDue={reviewDue} reviewBuilding={reviewBuilding}
                            practiceableIds={practiceIds} onStartReview={startReview} onPractice={startPractice} onOpenLesson={openLesson} />
                    )}
                    {view === 'achievements' && (
                        <AchievementsView t={t} locale={locale} courses={courses} lessonsOf={lessonsOf}
                            completedMap={completedMap} masteredMap={masteredMap} isLocked={isLocked} isComplete={isComplete} lockedReasonFor={lockedReasonFor}
                            earnedBadges={earnedBadges.length ? earnedBadges : [...earnedBadgeIds].map((id) => ({ badgeId: id }))}
                            certificates={certificates} levelInfo={levelInfo} busyCertId={busyCertId}
                            onEarnCert={onEarnCert} onViewCert={onViewCert} onOpenCourse={openCourse} capstoneChecks={capstoneChecks} />
                    )}
                    {view === 'overview' && (
                        <OverviewView t={t} user={user} hasFeature={hasFeature} courses={courses} lessonsOf={lessonsOf}
                            completedMap={completedMap} isLocked={isLocked} isComplete={isComplete} lockedReasonFor={lockedReasonFor}
                            path={path === 'skipped' ? null : path}
                            continueTarget={continueTarget} reviewDue={reviewDue} reviewBuilding={reviewBuilding}
                            onStartLesson={startLesson} onStartReview={startReview} onOpenCourse={openCourse}
                            query={query} onlyAvailable={onlyAvailable} />
                    )}
                </div>
            </LibraryPage>
            {certificate}
        </div>
    );
}
