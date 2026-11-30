/**
 * The image limit of one user, checked before every image generation (see
 * imageLimit.mts for how the limits of user, group and organisation resolve).
 * Called from core/media/imageGeneration.mts, which every image path goes
 * through, so chat, agents, automations and the icon generator share one count.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type ImageWindow = 'hour' | 'day' | 'week' | 'month';
type ImageLimits = Partial<Record<ImageWindow, number>>;
type ImageCounts = Record<ImageWindow, number>;

// A plain require: the SPA's typecheck follows imports into this file, and an
// import path ending in .mts is an error there.
const { resolveEffectiveImageLimits, exceededImageWindow, IMAGE_WINDOW_MS } = nodeRequire('./imageLimit.mts') as {
    resolveEffectiveImageLimits(input: { userLimits: unknown; groupLimits: readonly unknown[]; orgLimits: unknown }): ImageLimits | null;
    exceededImageWindow(limits: ImageLimits | null, counts: ImageCounts): { window: ImageWindow; limit: number; used: number } | null;
    IMAGE_WINDOW_MS: Record<ImageWindow, number>;
};

interface UserStore {
    getImageLimitInputs(userId: string): Promise<{ userLimits: unknown; groupLimits: unknown[]; orgLimits: unknown }>;
}
interface UsageStore {
    getUserImageCounts(userId: string, windowMs: Record<ImageWindow, number>): Promise<ImageCounts>;
    getImageWindowResetAt(userId: string, windowMs: number, offset: number): Promise<Date | null>;
}
interface Log { warn(message: string): void }
interface HttpErrors { unavailable(code: string, message: string): Error }

// Resolved at call time so a test can swap the store's functions.
const userStore = () => nodeRequire('../../stores/userStore') as UserStore;
const usageStore = () => nodeRequire('../../stores/usageStore') as UsageStore;
const log = () => nodeRequire('../../telemetry/log') as Log;
const httpErrors = () => nodeRequire('../../shared/httpErrors') as HttpErrors;

const WINDOW_TEXT: Record<ImageWindow, string> = {
    hour: 'hour',
    day: '24 hours',
    week: '7 days',
    month: '30 days',
};

/** What a used-up limit looks like to the caller. */
export interface ImageLimitReached {
    window: ImageWindow;
    limit: number;
    used: number;
    message: string;
    /** When the next image is possible again (ISO time); null when it cannot be told. */
    resetAt?: string | null;
}

/** The tightest limit after a reservation: how many images are left in which window. */
export interface ImagesLeft { window: ImageWindow; limit: number; left: number }

export interface ImageReservation {
    /** How many images may be generated now (at most what was asked). */
    granted: number;
    /** What is left after these, in the tightest window; null when no limit applies. */
    remaining: ImagesLeft | null;
    /** Hand the reservation back: after the usage rows are written, or when generation failed. Idempotent. */
    release(): void;
}

/** The limits that apply to a user and how much of each is used; null when no limit applies. */
export async function getImageQuota(userId: string): Promise<{ limits: ImageLimits; used: ImageCounts } | null> {
    const limits = resolveEffectiveImageLimits(await userStore().getImageLimitInputs(userId));
    if (!limits) return null;
    return { limits, used: await usageStore().getUserImageCounts(userId, IMAGE_WINDOW_MS) };
}

/**
 * The used-up limit of a user, or null when they may generate another image.
 * A call without a user (a system job) has no limit to check.
 *
 * Fails CLOSED, like the monthly AI budget: when the limits or the count
 * cannot be read this throws (503) instead of returning null, because null
 * would lift the limit for as long as the database hiccups.
 */
export async function checkImageLimit(userId: string | null | undefined): Promise<ImageLimitReached | null> {
    if (!userId) return null;
    try {
        const quota = await getImageQuota(userId);
        if (!quota) return null;
        const hit = exceededImageWindow(quota.limits, quota.used);
        if (!hit) return null;
        return {
            ...hit,
            message: `You have reached your image limit (${hit.limit} per ${WINDOW_TEXT[hit.window]}). Try again later or contact your administrator.`,
        };
    } catch (err) {
        log().warn(`[Limits] image limit lookup failed: ${err instanceof Error ? err.message : String(err)}`);
        throw httpErrors().unavailable('image_limit_unavailable', 'Your image limit could not be checked');
    }
}

// ─── Reservations ────────────────────────────────────────────────────────────
//
// The usage row of an image is written after the provider answered, so a check
// that only counts rows lets every call of one round (they run in parallel)
// pass on the same count. A reservation counts the images that are being made
// too: under a per-user lock it reads the count, adds what this process has
// reserved and not yet released, and takes what is left. The reservation is
// released after the usage rows are written (for a moment an image counts
// twice, never zero times) or when generation failed.

const pending = new Map<string, number>();
const locks = new Map<string, Promise<unknown>>();

/** Run `fn` with the user's lock held; the next caller of the same user waits for it. */
async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    const before = locks.get(userId) || Promise.resolve();
    const run = before.then(fn, fn);
    const settled = run.then(() => undefined, () => undefined);
    locks.set(userId, settled);
    try {
        return await run;
    } finally {
        if (locks.get(userId) === settled) locks.delete(userId);
    }
}

function addPending(userId: string, n: number): void {
    const next = (pending.get(userId) || 0) + n;
    if (next > 0) pending.set(userId, next); else pending.delete(userId);
}

function reservation(userId: string, granted: number, remaining: ImagesLeft | null): ImageReservation {
    addPending(userId, granted);
    let released = false;
    return {
        granted, remaining,
        release() {
            if (released) return;
            released = true;
            addPending(userId, -granted);
        },
    };
}

/** When a used-up window frees one image again; null when the log cannot tell (the images are still being made). */
async function resetAtOf(userId: string, window: ImageWindow, limit: number, used: number): Promise<string | null> {
    if (used < limit) return null;
    try {
        const at = await usageStore().getImageWindowResetAt(userId, IMAGE_WINDOW_MS[window], used - limit);
        return at ? new Date(at.getTime() + IMAGE_WINDOW_MS[window]).toISOString() : null;
    } catch (err) {
        log().warn(`[Limits] image limit reset time unknown: ${err instanceof Error ? err.message : String(err)}`);
        return null;
    }
}

/**
 * Reserve up to `requested` images for a user. Answers the reservation (with
 * `granted` cut to what the limits leave), or the used-up limit with the
 * moment it frees up. A call without a user (a system job) has no limit.
 * Fails closed like checkImageLimit (503) when the limits cannot be read.
 */
export async function reserveImages(userId: string | null | undefined, requested: number): Promise<{ reservation: ImageReservation } | { reached: ImageLimitReached }> {
    const want = Math.max(1, Math.floor(requested) || 1);
    if (!userId) return { reservation: reservation('', want, null) };
    return withUserLock(userId, async () => {
        let quota;
        try {
            quota = await getImageQuota(userId);
        } catch (err) {
            log().warn(`[Limits] image limit lookup failed: ${err instanceof Error ? err.message : String(err)}`);
            throw httpErrors().unavailable('image_limit_unavailable', 'Your image limit could not be checked');
        }
        if (!quota) return { reservation: reservation(userId, want, null) };
        const inFlight = pending.get(userId) || 0;
        let tightest: { window: ImageWindow; limit: number; used: number; left: number } | null = null;
        for (const window of Object.keys(IMAGE_WINDOW_MS) as ImageWindow[]) {
            const limit = quota.limits[window];
            if (limit === undefined || limit <= 0) continue;
            const used = quota.used[window] + inFlight;
            const left = limit - used;
            if (!tightest || left < tightest.left) tightest = { window, limit, used, left };
        }
        if (!tightest) return { reservation: reservation(userId, want, null) };
        if (tightest.left <= 0) {
            const { window, limit } = tightest;
            const logged = quota.used[window];
            return {
                reached: {
                    window, limit, used: tightest.used,
                    message: `You have reached your image limit (${limit} per ${WINDOW_TEXT[window]}). Try again later or contact your administrator.`,
                    resetAt: await resetAtOf(userId, window, limit, logged),
                },
            };
        }
        const granted = Math.min(want, tightest.left);
        return { reservation: reservation(userId, granted, { window: tightest.window, limit: tightest.limit, left: tightest.left - granted }) };
    });
}
