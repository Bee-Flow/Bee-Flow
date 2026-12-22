/** Reserved namespace for public visitors, independent of the public app projector. */
export const ANON_VIEWER_PREFIX = 'anon:';

type Obj = Record<string, unknown>;

/** A write and its retry key must use the same server-resolved actor. */
export function submissionActor(app: { userId: string }, ctx: Obj, viewer: Obj): string | null {
    const { id, role } = viewer;
    if (typeof id !== 'string' || !id || typeof role !== 'string' || !role) return null;
    if (role === 'owner' && app.userId !== id) return null;
    if ((ctx.viewerId && ctx.viewerId !== id) || (ctx.role !== undefined && ctx.role !== role)) return null;
    return id;
}

/** Files and paged reads require a signed-in actor, including in background actions. */
export function signedInActor(app: { userId: string }, ctx: Obj, viewer: Obj): string | null {
    const id = submissionActor(app, ctx, viewer);
    return id && !id.startsWith(ANON_VIEWER_PREFIX) && viewer.role !== 'public' ? id : null;
}
