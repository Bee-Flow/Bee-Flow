/**
 * The paper size of a Word document, read from one place.
 *
 * `DOCUMENT_PAGE_SIZE` is `A4` (the default) or `Letter`; anything else is A4.
 * Sizes are in twips (1/1440 inch), portrait, the unit Word and the document
 * writers take.
 */

export interface PageSize {
    name: 'A4' | 'Letter';
    width: number;
    height: number;
}

const SIZES: Record<'A4' | 'Letter', PageSize> = {
    A4: { name: 'A4', width: 11906, height: 16838 },
    Letter: { name: 'Letter', width: 12240, height: 15840 },
};

/** The configured page size; `env` is injectable for tests. */
export function documentPageSize(env: Record<string, string | undefined> = process.env): PageSize {
    const wanted = String(env.DOCUMENT_PAGE_SIZE ?? '').trim().toLowerCase();
    return wanted === 'letter' ? { ...SIZES.Letter } : { ...SIZES.A4 };
}
