/**
 * The footer of a designed document as a real page footer: on the bottom of every page, never floating
 * in the middle of the last one.
 *
 * A footer in the flow of the document is printed where the text ends. A footer that a document asks for (a
 * `<footer>` or an element with the class `doc-footer`, directly in the body or in plain wrappers) is therefore
 * lifted out before the PDF is made: its look (computed styles, inlined) becomes Chromium's footer template, which is
 * drawn in the bottom margin of every page, and the page's bottom margin grows to hold it. An element with the class
 * `pageNumber` or `totalPages` inside it is filled in by Chromium ("Page 2 of 3").
 *
 * What is not lifted: a footer inside a section, article, table or list (it belongs to that part), one with the class
 * `doc-footer-flow` (stay in the flow: the way to opt out), one that is `display: none` (the document's "no footer"
 * setting) and one the document positions itself (`position: fixed` or `absolute`).
 *
 *   liftPageFooter(page) → { template } | null     runs in the Chromium page, before the layout lint and the PDF
 *
 * The lifting itself is shared with the page header (./pageBand.mts).
 */
import { bandScript, bandTemplate, liftBand, type BandPage } from './pageBand.mts';

/** What the lift needs of a Playwright page. */
export type FooterPage = BandPage;

export interface LiftedFooter {
    /** Chromium's `footerTemplate`. */
    template: string;
    /** The bottom margin the page now has, in CSS pixels. */
    marginBottom: number;
}

/** Runs in the page. Answers `{ html, height, margin, ml, mr, inset }` or null when there is no footer to lift. */
export const LIFT_SCRIPT = bandScript('footer');

/** Chromium's footer template around the lifted footer: the page's side margins, and the space under it. */
export function footerTemplate(html: string, edges: { ml: number; mr: number; inset: number }): string {
    return bandTemplate('footer', html, edges);
}

/**
 * Lift the footer the document asks for into the page footer; null when there is none or the page cannot be
 * measured (the PDF is made all the same, with the footer where the text puts it).
 */
export async function liftPageFooter(page: FooterPage): Promise<LiftedFooter | null> {
    const band = await liftBand('footer', page);
    return band ? { template: band.template, marginBottom: band.margin } : null;
}
