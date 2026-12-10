import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { readLearningPath, saveLearningPath } from '@/api/learningPath';
import { issueCertificate } from '@/api/achievements';
import { generatePractice } from '@/api/practiceClient';
import { useAchievementsQuery, useLearnerSettingsQuery, useLearningCatalogQuery, useMyAssignmentsQuery } from '@/api/queries/learningCenter';
import { getActionCheck, runActionCheck, applicableCriteria } from '@/components/onboarding/actionChecks';
import {
    resolveCourses, courseLessons, isCourseComplete, completedCourseIds, courseLocked, earnedBadgesFromProgress,
    xpFromProgress, getCourse, getCertificate, applyServerCatalog, catalogVersion,
} from '@/components/onboarding/courses';
import { orderCoursesForPath } from '@/components/onboarding/learningPaths';
import { readLearningProgress, lessonEntryComplete, lessonEntryMastered, resetLearningProgress } from '@/components/onboarding/learningProgress';
import { LESSON_COMPLETE_EVENT, registerServerLessons, registerEphemeralLesson, getLesson } from '@/components/onboarding/lessons';
import { openLessonPlayer } from '@/components/onboarding/learnHelp/learnActions';
import {
    countReviewDue, buildReviewSession, lessonPracticeSteps, practiceItemToQuizStep, PRACTICE_LESSON_IDS, REVIEW_SESSION_SIZE,
} from '@/components/onboarding/reviewEngine';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useTranslation } from '@/hooks/useTranslation';
import { logger } from '@/utils/logger';
import type { MyAssignment } from '@/api/queries/learningCenter';
import type { ProgressMap, Course, PracticeItem, ServerCatalog, ServerLessonDoc } from '@/api/lessons.types';
import type { LocaleCoverage } from '@/components/admin/product-website/shell/LocaleMenu';
import { splitCapstone, nextLessonIn, CAPSTONE_CHECK_ID } from '../settings/learning/curriculum';
import type { CertificateRecord, LearningCenterUser } from './learnPage.types';

/**
 * The Learning Center's state, apart from what it draws: progress (server-authoritative, mirrored locally), the
 * catalog (the server's overlaid on the bundled one), the learner's path (their role), review and practice sessions
 * and certificates. The page and its parts read it; nothing here renders.
 */

function completionMap(progressMap: ProgressMap, test: (entry: ProgressMap[string]) => boolean) {
    const map: Record<string, boolean> = {};
    Object.keys(progressMap || {}).forEach((id) => { if (test(progressMap[id])) map[id] = true; });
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
const NO_ASSIGNMENTS: MyAssignment[] = [];

interface ContinueTarget { course: Course; lesson: ReturnType<typeof courseLessons>[number]; index: number; total: number }

/** Progress: the local mirror first, then the server's copy once it arrives, refreshed after every lesson. */
function useProgress(user: LearningCenterUser, onLessonDone: () => void) {
    const [progressMap, setProgressMap] = useState<ProgressMap>({});
    const refreshLocal = useCallback(() => setProgressMap(readLearningProgress(user)), [user]);
    // Seed from the local mirror once per user id: the seed and the mirror read the current user.
    const seedFromLocal = useEffectEvent(() => refreshLocal());
    useEffect(() => { seedFromLocal(); }, [user?.id]);
    const serverSettings = useLearnerSettingsQuery(user).data;
    const serverPath = typeof serverSettings?.learningPath === 'string' && serverSettings.learningPath ? serverSettings.learningPath : null;
    const [hydratedFrom, setHydratedFrom] = useState<typeof serverSettings>(undefined);
    const [hydratedPath, setHydratedPath] = useState<string | null>(null);
    if (serverSettings && serverSettings !== hydratedFrom) {
        setHydratedFrom(serverSettings);
        setProgressMap(serverSettings.learningProgress || {});
        if (serverPath) setHydratedPath(serverPath);
    }
    useEffect(() => {
        const onDone = () => { refreshLocal(); onLessonDone(); };
        window.addEventListener(LESSON_COMPLETE_EVENT, onDone);
        return () => window.removeEventListener(LESSON_COMPLETE_EVENT, onDone);
    }, [refreshLocal, onLessonDone]);
    const completedMap = useMemo(() => completionMap(progressMap, lessonEntryComplete), [progressMap]);
    const masteredMap = useMemo(() => completionMap(progressMap, lessonEntryMastered), [progressMap]);
    return { progressMap, setProgressMap, completedMap, masteredMap, hydratedPath };
}

/** Review and practice sessions: a throwaway lesson built from mistakes, stale lessons and AI practice items. */
function useSessions(user: LearningCenterUser, practiceIds: Set<string>) {
    const { t, locale } = useTranslation();
    const [reviewBuilding, setReviewBuilding] = useState(false);
    const busyRef = useRef(false);

    const fetchPracticeItems = useCallback(async (lessonIds: string[], count: number) => {
        const wanted = lessonIds.filter((id) => practiceIds.has(id));
        if (!wanted.length || count <= 0) return { items: [], practiceId: null };
        const result = await Promise.race([
            generatePractice({ lessonIds: wanted, count, locale }),
            new Promise<null>((resolve) => { setTimeout(() => resolve(null), PRACTICE_SOFT_TIMEOUT_MS); }),
        ]);
        return result?.items?.length ? { items: result.items, practiceId: result.practiceId } : { items: [], practiceId: null };
    }, [practiceIds, locale]);

    const runBusy = useCallback(async (work: () => Promise<void>) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setReviewBuilding(true);
        try { await work(); } finally {
            busyRef.current = false;
            setReviewBuilding(false);
        }
    }, []);

    const startReview = useCallback(() => runBusy(async () => {
        const progress = readLearningProgress(user);
        const dry = buildReviewSession({ progressMap: progress, getLessonFn: getLesson });
        const room = Math.max(0, REVIEW_SESSION_SIZE - dry.steps.length);
        const { items, practiceId } = await fetchPracticeItems(dry.sourceLessonIds, Math.min(room || 2, 3));
        const { steps } = buildReviewSession({ progressMap: progress, getLessonFn: getLesson, practiceItems: items, practiceId });
        if (!steps.length) return;
        const id = registerEphemeralLesson({ titleFallback: t('learn.review.session_title', 'Review session'), icon: '🧠', kind: 'review', steps });
        openLessonPlayer(id);
    }), [runBusy, user, fetchPracticeItems, t]);

    const startPractice = useCallback((lessonId: string) => runBusy(async () => {
        const lesson = getLesson(lessonId);
        if (!lesson) return;
        const { items, practiceId } = await fetchPracticeItems([lessonId], 3);
        const steps = items.length ? items.map((item: PracticeItem) => practiceItemToQuizStep(item, practiceId)) : lessonPracticeSteps(lesson);
        if (!steps.length) return;
        const id = registerEphemeralLesson({
            titleFallback: t('learn.practice.session_title', 'Practice: {lesson}').replace('{lesson}', t(lesson.titleKey, lesson.titleFallback)),
            icon: '✨', kind: 'review', steps,
        });
        openLessonPlayer(id);
    }), [runBusy, fetchPracticeItems, t]);

    return { reviewBuilding, startReview, startPractice };
}

/** Achievements: badges and certificates from the server, what each certificate still misses, and issuing one. */
function useCertificates(user: LearningCenterUser, hasFeature: (name: string) => boolean) {
    const achievements = useAchievementsQuery<AchievementsRead>(user?.id);
    const { refetch } = achievements;
    const loadAchievements = useCallback(async () => { await refetch(); }, [refetch]);
    const certificates = useMemo<CertificateRow[]>(() => (achievements.data?.certificates || []).map((c) => {
        const def = getCertificate(c.certificateId);
        const courseIds = def?.track ? resolveCourses(user, { hasFeature }).filter((x) => x.track === def.track).map((x) => x.id) : [];
        return { ...c, courseIds };
    }), [achievements.data, user, hasFeature]);
    const earnedBadges = Array.isArray(achievements.data?.badges) ? achievements.data.badges : NO_BADGES;
    const [certModal, setCertModal] = useState<CertificateRecord | null>(null);
    const [busyCertId, setBusyCertId] = useState<string | null>(null);
    const issue = useCallback(async (certificateId: string, makePublic: boolean) => {
        setBusyCertId(certificateId);
        try {
            setCertModal(await issueCertificate(certificateId, { makePublic }));
            await loadAchievements();
        } catch (err) { logger.debug('surfaced by the disabled state; user can retry', err); }
        finally { setBusyCertId(null); }
    }, [loadAchievements]);
    const onEarnCert = useCallback((cert: { certificateId: string }) => issue(cert.certificateId, false), [issue]);
    const onTogglePublic = useCallback(async (makePublic: boolean) => { if (certModal) await issue(certModal.certificateId, makePublic); }, [certModal, issue]);
    return { certificates, earnedBadges, loadAchievements, certModal, setCertModal, busyCertId, onEarnCert, onTogglePublic };
}

interface CapstoneArgs {
    active: boolean;
    capstone: Course | null | undefined;
    rest: Course[];
    isComplete: (c: Course | null) => boolean;
    user: LearningCenterUser;
    hasFeature: (name: string) => boolean;
}

/** The capstone's live checks, for the achievements table ("1/4 checks"); asked only while that table is on screen. */
function useCapstoneChecks({ active, capstone, rest, isComplete, user, hasFeature }: CapstoneArgs) {
    const [checks, setChecks] = useState<{ done: number; total: number } | null>(null);
    useEffect(() => {
        if (!active || !capstone) return undefined;
        let cancelled = false;
        (async () => {
            const ctx = { user, hasFeature };
            const criteria = applicableCriteria(getActionCheck(CAPSTONE_CHECK_ID), ctx);
            const r = await runActionCheck(CAPSTONE_CHECK_ID, ctx);
            if (cancelled) return;
            const passed = criteria.filter((c) => r.passes?.[c.id]).length;
            setChecks({ done: (isComplete(capstone) ? criteria.length : passed) + (rest.every(isComplete) ? 1 : 0), total: criteria.length + 1 });
        })();
        return () => { cancelled = true; };
    }, [active, capstone, user, hasFeature, isComplete, rest]);
    return checks;
}

/** The server's catalog laid over the bundled one: its version (which invalidates what was read of the catalog) and the practiceable lessons. */
function useCatalog() {
    const [bundledVersion] = useState(() => catalogVersion());
    const [bundledPracticeIds] = useState(() => new Set(PRACTICE_LESSON_IDS));
    const serverCatalog = useLearningCatalogQuery(overlayServerCatalog).data;
    const practiceIds = useMemo(
        () => (serverCatalog?.practiceLessonIds.length ? new Set(serverCatalog.practiceLessonIds) : bundledPracticeIds),
        [serverCatalog, bundledPracticeIds],
    );
    return { catVersion: serverCatalog?.version ?? bundledVersion, practiceIds };
}

/** The learner's path (their role): the local choice, replaced once by the server's when it arrives, and a new pick saved. */
function usePath(user: LearningCenterUser, hydratedPath: string | null) {
    const [pickedPath, setPickedPath] = useState<string | null>(null);
    const [localPath] = useState(() => readLearningPath(user));
    const onPickPath = useCallback(async (pathId: string) => {
        setPickedPath(pathId);
        try { await saveLearningPath(user, pathId); } catch (err) { logger.debug('mirrored locally', err); }
    }, [user]);
    return { path: pickedPath ?? hydratedPath ?? localPath, onPickPath };
}

/** The courses this person sees in path order, and what the screens ask of a course: its lessons, lock and completion. */
interface CoursesArgs {
    user: LearningCenterUser;
    hasFeature: (name: string) => boolean;
    path: string;
    catVersion: number;
    completedMap: Record<string, boolean>;
    masteredMap: Record<string, boolean>;
}

function useCourses({ user, hasFeature, path, catVersion, completedMap, masteredMap }: CoursesArgs) {
    const { t } = useTranslation();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- catVersion invalidates the module-level catalog
    const visibleCourses = useMemo(() => resolveCourses(user, { hasFeature }), [user, hasFeature, catVersion]);
    const courses = useMemo(() => orderCoursesForPath(visibleCourses, path), [visibleCourses, path]);
    const lessonsOf = useCallback((course: Course | null) => courseLessons(course, user, hasFeature), [user, hasFeature]);
    /* eslint-disable react-hooks/exhaustive-deps -- catVersion invalidates the module-level catalog */
    const doneCourseIds = useMemo(() => completedCourseIds(completedMap, user, hasFeature), [completedMap, user, hasFeature, catVersion]);
    const earnedBadgeIds = useMemo(() => new Set(earnedBadgesFromProgress(completedMap, user, hasFeature).map((b) => b.id)), [completedMap, user, hasFeature, catVersion]);
    const levelInfo = useMemo(() => xpFromProgress(completedMap, user, hasFeature, masteredMap), [completedMap, masteredMap, user, hasFeature, catVersion]);
    /* eslint-enable react-hooks/exhaustive-deps */
    const isLocked = useCallback((course: Course | null) => courseLocked(course, doneCourseIds), [doneCourseIds]);
    const isComplete = useCallback((course: Course | null) => isCourseComplete(course, completedMap, user, hasFeature), [completedMap, user, hasFeature]);
    const lockedReasonFor = useCallback((course: Course) => {
        const blocker = (course.prereqCourseIds || []).map(getCourse).find((c) => c && !doneCourseIds.includes(c.id));
        return blocker ? t('learn.course.locked_reason', 'Complete {course} first').replace('{course}', t(blocker.titleKey, blocker.titleFallback)) : '';
    }, [doneCourseIds, t]);
    // "Continue where you left off": the first not-complete lesson in the first unlocked, incomplete course, in PATH order.
    const continueTarget = useMemo<ContinueTarget | null>(() => {
        for (const course of courses) {
            if (isLocked(course) || isComplete(course)) continue;
            const lessons = lessonsOf(course);
            const next = nextLessonIn(lessons, completedMap);
            if (next) return { course, lesson: next.lesson, index: next.index, total: lessons.length };
        }
        return null;
    }, [courses, isLocked, isComplete, lessonsOf, completedMap]);
    return { courses, lessonsOf, earnedBadgeIds, levelInfo, isLocked, isComplete, lockedReasonFor, continueTarget };
}

export function useLearningCenter(user: LearningCenterUser, { achievementsOnScreen }: { achievementsOnScreen: boolean }) {
    const { hasFeature } = useLicenseContext();
    const { catVersion, practiceIds } = useCatalog();
    const certs = useCertificates(user, hasFeature);
    const { loadAchievements } = certs;
    const assigned = useMyAssignmentsQuery(user?.id);
    const { refetch: refetchAssigned } = assigned;
    // A finished lesson moves the achievements and what is still open of an assignment.
    const onLessonDone = useCallback(() => { loadAchievements(); refetchAssigned(); }, [loadAchievements, refetchAssigned]);
    const { progressMap, setProgressMap, completedMap, masteredMap, hydratedPath } = useProgress(user, onLessonDone);
    const { path, onPickPath } = usePath(user, hydratedPath);
    const c = useCourses({ user, hasFeature, path, catVersion, completedMap, masteredMap });
    const reviewDue = useMemo(() => countReviewDue(progressMap, getLesson), [progressMap]);
    const sessions = useSessions(user, practiceIds);
    const onReset = useCallback(async () => {
        setProgressMap({});
        try { await resetLearningProgress(user); } catch (err) { logger.debug('best-effort', err); }
        loadAchievements();
    }, [user, setProgressMap, loadAchievements]);
    const { capstone, rest } = useMemo(() => splitCapstone(c.courses), [c.courses]);
    const capstoneChecks = useCapstoneChecks({ active: achievementsOnScreen, capstone, rest, isComplete: c.isComplete, user, hasFeature });
    const startLesson = useCallback((lessonId: string, courseId: string | null, opts: { layout?: string } = {}) => {
        openLessonPlayer(lessonId, { courseId, layout: opts.layout === 'docked' ? 'docked' : null });
    }, []);
    const { courses, lessonsOf } = c;
    const openLesson = useCallback((lessonId: string) => {
        const course = courses.find((x) => lessonsOf(x).some((l) => l.id === lessonId)) || null;
        startLesson(lessonId, course?.id || null);
    }, [courses, lessonsOf, startLesson]);

    return {
        ...c, ...sessions, hasFeature, path, onPickPath, progressMap, completedMap, masteredMap, practiceIds, reviewDue,
        capstoneChecks, startLesson, openLesson, onReset, assignments: assigned.data ?? NO_ASSIGNMENTS,
        anyProgress: Object.keys(completedMap).length > 0,
        earnedBadges: certs.earnedBadges.length ? certs.earnedBadges : [...c.earnedBadgeIds].map((id) => ({ badgeId: id })),
        certificates: certs.certificates, certModal: certs.certModal, setCertModal: certs.setCertModal, busyCertId: certs.busyCertId,
        onEarnCert: certs.onEarnCert, onTogglePublic: certs.onTogglePublic,
    };
}

export type LearningCenterState = ReturnType<typeof useLearningCenter>;
