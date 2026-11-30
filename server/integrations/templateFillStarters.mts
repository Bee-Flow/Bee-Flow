/**
 * The built-in templates (core/documents/documentStarters.js: Quote, Invoice,
 * Letter, …) as templates the chat can fill in, next to the person's own. They
 * are not rows in the store: their id is `starter:<id>`, and filling one in
 * makes the person's own document from it, exactly as Documents → New
 * document does (POST /api/studio-documents with starterId), in the language
 * the person reads.
 */

import { createRequire } from 'node:module';
import { readerLocale } from '../core/documents/serverNames.mts';
import type { TemplateDoc } from '../core/documents/templateValues.mts';

const nodeRequire = createRequire(import.meta.url);

export const STARTER_PREFIX = 'starter:';

type Starter = { id: string, name: string, docType: string, description?: string, bodyHtml: string, css: string, settings: Record<string, unknown> };

/** Where the built-in templates come from for a person: injectable, so the tools can be tested without a database. */
export type StarterSource = (userId: string) => Promise<TemplateDoc[]>;

/** The built-in templates in `locale`, shaped as templates. */
export function starterTemplates(locale: string): TemplateDoc[] {
    const { starters } = nodeRequire('../core/documents/documentStarters') as { starters: (locale: string) => Starter[] };
    return starters(locale).map((s) => ({
        id: `${STARTER_PREFIX}${s.id}`, name: s.name, kind: 'template', docType: s.docType, description: s.description || '',
        bodyHtml: s.bodyHtml, css: s.css, settings: s.settings, categories: [],
    }));
}

/** The built-in templates in the language the person reads. */
export const realStarters: StarterSource = async (userId) => starterTemplates(await readerLocale(userId));

export const isStarterId = (id: string): boolean => id.startsWith(STARTER_PREFIX);

/** The built-in templates whose name matches `query` (all of them without one). */
export function matchingStarters(list: TemplateDoc[], query: string): TemplateDoc[] {
    const q = query.trim().toLowerCase();
    return q ? list.filter((s) => s.name.toLowerCase().includes(q) || String(s.description || '').toLowerCase().includes(q)) : list;
}
