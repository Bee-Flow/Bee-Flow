/**
 * PUT /api/languages/user/locale — the language the signed-in person reads Bee Flow in, saved on their own
 * account (users.preferred_locale), so what the server writes to them (notifications, mail) is in it too.
 *
 *   body { locale }   the code of a language the install offers (languageStore.getAvailableLocales)
 *   200 { locale } · 400 `invalid_request` for any other field or no locale · 400 `locale_unavailable`
 *
 * Only the caller's own row: the id comes from the session, the body names nothing but the language.
 * Mounted next to routes/admin/languageRoutes.js under /api/languages.
 */
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (s: { body?: unknown }) => RequestHandler };
const { bodyOf, worded } = nodeRequire('../core/http/schemaParts.js') as {
    bodyOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType;
    worded: (message: string) => import('zod').ZodString;
};
const { HttpError } = nodeRequire('../core/http/errors.js') as typeof import('../shared/httpErrors.js');

export interface OwnLanguageDeps {
    requireAuth: RequestHandler;
    /** The languages the install offers. */
    availableLocales: () => Promise<Array<{ code?: unknown } | null>>;
    /** Write the person's account language. */
    saveLocale: (userId: string, locale: string) => Promise<unknown>;
}

const LOCALE_TEXT = 'locale is the code of a language this install offers, like "nl".';
const OwnLocaleBody = bodyOf({ locale: worded(LOCALE_TEXT).trim().min(1, LOCALE_TEXT) }, 'Saving your language');

function defaults(): OwnLanguageDeps {
    const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: RequestHandler };
    return {
        requireAuth,
        availableLocales: () => (nodeRequire('../stores/languageStore.js') as { getAvailableLocales: OwnLanguageDeps['availableLocales'] }).getAvailableLocales(),
        saveLocale: (userId, locale) => (nodeRequire('../stores/userStore.js') as { updateUser: (id: string, f: { preferredLocale: string }) => Promise<unknown> }).updateUser(userId, { preferredLocale: locale }),
    };
}

export function makeOwnLanguageRouter(over: Partial<OwnLanguageDeps> = {}): Router {
    const deps: OwnLanguageDeps = { ...defaults(), ...over };
    const router = express.Router();
    router.put('/user/locale', deps.requireAuth, validate({ body: OwnLocaleBody }), async (req: Request, res: Response) => {
        const { locale } = req.body as { locale: string };
        if (!(await deps.availableLocales()).some((l) => l?.code === locale)) {
            throw new HttpError(400, 'locale_unavailable', `The language "${locale}" is not offered here.`);
        }
        const session = req.session as unknown as { user: { id: string } };
        await deps.saveLocale(String(session.user.id), locale);
        res.json({ locale });
    });
    return router;
}
