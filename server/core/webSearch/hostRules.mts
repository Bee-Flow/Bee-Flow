/**
 * Which web results a search keeps, and in what order: one site cannot fill a
 * search's results, and pages that are rarely the best source for a fact
 * (social network posts, short videos) go below the others, so the pages read
 * for an answer and listed first under it are the informative ones.
 *
 *   maxPerHost()                WEB_SEARCH_MAX_PER_HOST: results of one site per search (default 2, 0 = unlimited)
 *   demotedHosts()              the built-in list plus WEB_SEARCH_DEMOTED_HOSTS (comma separated)
 *   isDemoted(url, extra?)      whether a result address is on that list
 *   demoteLowValue(list, urlOf) the list with the demoted results after the others, each group in its own order;
 *                               nothing is removed
 *
 * A listed host also covers its subdomains (m.facebook.com). A name ending in
 * ".*" covers that name under every top-level domain (pinterest.* is
 * pinterest.com, pinterest.nl, ...). A name with a path covers only addresses
 * under that path (youtube.com/shorts: short videos, not every video).
 */

import { envInt } from '../../utils/envNumber.mts';
import { resultHost } from './pageKey.mts';

/** Kept short on purpose: user-post platforms whose pages seldom state a fact better than the site they talk about. */
export const DEFAULT_DEMOTED_HOSTS: readonly string[] = Object.freeze([
    'instagram.com', 'facebook.com', 'tiktok.com', 'x.com', 'twitter.com', 'threads.net', 'pinterest.*', 'youtube.com/shorts',
]);

export function maxPerHost(): number {
    return envInt('WEB_SEARCH_MAX_PER_HOST', 2, { min: 0 });
}

function extraHosts(): string[] {
    const raw = process.env.WEB_SEARCH_DEMOTED_HOSTS || '';
    return raw.split(',').map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '')).filter(Boolean);
}

export function demotedHosts(): string[] {
    return [...new Set([...DEFAULT_DEMOTED_HOSTS, ...extraHosts()])];
}

function hostMatches(host: string, rule: string): boolean {
    if (rule.endsWith('.*')) return `.${host}`.includes(`.${rule.slice(0, -1)}`);
    return host === rule || host.endsWith(`.${rule}`);
}

function ruleMatches(host: string, path: string, rule: string): boolean {
    const slash = rule.indexOf('/');
    if (slash < 0) return hostMatches(host, rule);
    const prefix = rule.slice(slash);
    return hostMatches(host, rule.slice(0, slash)) && (path === prefix || path.startsWith(`${prefix}/`));
}

export function isDemoted(url: string, rules: readonly string[] = demotedHosts()): boolean {
    const host = resultHost(url);
    if (!host) return false;
    const path = new URL(url).pathname.toLowerCase();
    return rules.some((rule) => ruleMatches(host, path, rule));
}

export function demoteLowValue<T>(list: readonly T[], urlOf: (item: T) => string): T[] {
    const rules = demotedHosts();
    const kept: T[] = [];
    const below: T[] = [];
    for (const item of list) (isDemoted(urlOf(item), rules) ? below : kept).push(item);
    return [...kept, ...below];
}
