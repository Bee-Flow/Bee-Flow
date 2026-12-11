/**
 * App Studio Builder: the `draft` SSE payload. The owner's editor adopts its definition and draws
 * it, so it goes through the same gate as every other definition a browser gets
 * (appStudio/codePolicy.mts definitionForViewer): with code in apps turned off for the app's
 * organisation, its React blocks come without compiled code and with the reason in its place.
 *
 *   send('draft', await draftEvent(draftWrap));
 */

import { definitionForViewer } from '../../../appStudio/codePolicy.mts';

export interface DraftWrapLike {
    appId?: unknown;
    def?: unknown;
    version?: unknown;
    /** The app's organisation id (routes/ai/appStudioBuilder/turnSetup.js sets it). */
    orgId?: unknown;
}

/** An SSE payload: a plain record (the routes' `send` takes any). */
export type DraftEvent = {
    appId: unknown;
    definition: unknown;
    version: unknown;
    [key: string]: unknown;
};

/** The `draft` event for the draft as it stands, as the owner's editor may draw it. */
export async function draftEvent(draftWrap: DraftWrapLike): Promise<DraftEvent> {
    return {
        appId: draftWrap.appId,
        definition: await definitionForViewer(draftWrap.def, typeof draftWrap.orgId === 'string' ? draftWrap.orgId : null),
        version: draftWrap.version,
    };
}
