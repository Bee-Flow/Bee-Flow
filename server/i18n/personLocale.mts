/**
 * The language a person reads in: their account's preferred one, else the first the request accepts, else English.
 * Where the server writes a sentence the person reads (a grid's numbers, a line of a chat answer).
 */
import { createRequire } from 'node:module';
import type { Request } from 'express';

const nodeRequire = createRequire(import.meta.url);

export type GetUser = (id: string) => Promise<{ preferredLocale?: string | null } | null>;

export async function personLocale(req: Pick<Request, 'acceptsLanguages'> | null | undefined, userId: string, getUser?: GetUser): Promise<string> {
    const read = getUser ?? (nodeRequire('../stores/userStore.js') as { getUser: GetUser }).getUser;
    const user = await read(userId).catch(() => null);
    if (user?.preferredLocale) return user.preferredLocale;
    const accepted = typeof req?.acceptsLanguages === 'function' ? req.acceptsLanguages().find((l) => l && l !== '*') : undefined;
    return accepted || 'en';
}
