/**
 * The trigger editor held to the web editor it ports (agent-hub
 * `Builder/flow/settings/triggerEditors.jsx`, `triggerFilters.jsx`,
 * `Builder/webhooks/webhookExamples.ts`):
 *
 *   - TEXTUAL: the kinds the select offers (and which only a primary trigger
 *     may be), each kind's band title, the legacy provider names, and — per
 *     app event — which filter form it gets, the keys that form writes in the
 *     web's order, the words on each row and the form's title;
 *   - EVALUATED: the cURL command and the secret mask, cut out of the web's
 *     own source and run beside the port.
 * A failure means the web editor changed: update the port, don't loosen this.
 */

import path from 'node:path';

import { CLIENT_DICT, readDict } from '@/core/i18n/dictionaryText';
import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { LEGACY_PROVIDER_LABELS } from './appEvent';
import { FILTER_FORMS } from './filters';
import { kindTitle, TRIGGER_KINDS } from './kinds';
import { buildCurlSnippet, maskSecret } from './webhook';
import type { Msg } from '../declarative/spec';

const BUILDER = path.resolve(__dirname, '../../../../../../../agent-hub/src/components/automation/Builder');
const read = (rel: string) => webSourceText(path.join(BUILDER, rel));
const client = readDict(CLIENT_DICT);
const editors = read('flow/settings/triggerEditors.tsx') + read('flow/settings/AppEventFields.tsx');
// The web's filter forms: triggerFilters.tsx, and the mail forms it imports.
const filters = `${read('flow/settings/triggerFilters.tsx')}\n${read('flow/settings/mailTriggerFilters.tsx')}`;

/** `t('key', 'English')` as the web writes it: the pair, with the English unescaped. */
const T = String.raw`t\(\s*'([a-z0-9_.]+)'\s*,\s*'((?:[^'\\]|\\.)*)'`;
const unescape = (s: string) => s.replace(/\\(['"\\])/g, '$1');
const pair = (m: RegExpMatchArray | null, at = 1): [string, string] | undefined => (m ? [m[at] as string, unescape(m[at + 1] as string)] : undefined);

/** One function's source: from `function Name(` to the next top-level declaration. */
function fnSource(src: string, name: string): string {
    const start = src.indexOf(`function ${name}(`);
    if (start < 0) throw new Error(`${name} is gone`);
    const rest = src.slice(start + 1);
    const end = rest.search(/\n(?:export |function |const [A-Z_]+ = |\/\/ )/);
    return src.slice(start, end < 0 ? undefined : start + 1 + end);
}

describe('the trigger kinds', () => {
    const select = editors.slice(editors.indexOf('<select'), editors.indexOf('</select>'));
    const options = [...select.matchAll(new RegExp(`(\\{!isSecondaryTrigger && )?<option value="([a-z_]+)">\\{${T}\\)\\}</option>`, 'g'))].map((m) => ({
        value: m[2],
        label: pair(m, 3),
        primaryOnly: !!m[1],
    }));

    it('offers the web’s kinds, in its order, with its words and its keys', () => {
        expect(options.length).toBe(7);
        expect(TRIGGER_KINDS.map((k) => ({ value: k.value, label: [k.label[0], k.label[1]], primaryOnly: k.primaryOnly }))).toEqual(options);
    });

    it('names each kind’s band as the web does', () => {
        const titles = /const kindTitle = ([\s\S]*?);\n/.exec(editors)?.[1] ?? '';
        const { triggerName } = loadWebModule('components/automation/Builder/flow/triggerLabels.ts');
        const webTitle = new Function('kind', 'triggerName', 't', `return ${titles};`);
        const capture = (key: string, label: string) => [key, label];
        for (const { value } of TRIGGER_KINDS) expect(kindTitle(value)).toEqual(webTitle(value, triggerName, capture));
    });

    it('knows the web’s legacy provider names', () => {
        const block = /const LEGACY_PROVIDER_LABELS(?:: [^=]+)? = \{([\s\S]*?)\};/.exec(editors)?.[1] ?? '';
        const web = Object.fromEntries([...block.matchAll(/'([^']+)': '([^']+)'/g)].map((m) => [m[1], m[2]]));
        expect(LEGACY_PROVIDER_LABELS).toEqual(web);
    });
});

describe('the app-event filters', () => {
    const map = /export const FILTER_FORM_BY_KEY(?:: [^=]+)? = \{([\s\S]*?)\};/.exec(filters)?.[1] ?? '';
    const webMap = [...map.matchAll(/'([^']+)': (\w+),/g)].map((m) => [m[1] as string, m[2] as string] as [string, string]);

    it('maps the same events, in the same order', () => {
        expect(webMap.length).toBe(28);
        expect(Object.keys(FILTER_FORMS)).toEqual(webMap.map(([k]) => k));
    });

    it('gives events that share a web form the same form', () => {
        const byFn = new Map<string, string[]>();
        for (const [key, fn] of webMap) byFn.set(fn, [...(byFn.get(fn) ?? []), key]);
        for (const keys of byFn.values()) {
            const forms = new Set(keys.map((k) => FILTER_FORMS[k]));
            expect(forms.size).toBe(1);
        }
        expect(byFn.size).toBe(17);
    });

    it.each(webMap.filter(([, fn], i) => webMap.findIndex(([, f]) => f === fn) === i))('%s writes the web’s keys in the web’s order', (key, fn) => {
        const src = fnSource(filters, fn);
        const webKeys = [...new Set([...src.matchAll(/setFilter\('(\w+)'/g)].map((m) => m[1]))];
        const ours = (FILTER_FORMS[key]?.fields ?? []).filter((f) => f.kind !== 'note').map((f) => f.id);
        expect(ours).toEqual(webKeys);
    });

    it.each(webMap.filter(([, fn], i) => fn !== 'MeetingNotesProcessedFilterFields' && webMap.findIndex(([, f]) => f === fn) === i))(
        '%s labels its rows and titles itself in the web’s words',
        (key, fn) => {
            const src = fnSource(filters, fn);
            const webLabels = [...src.matchAll(new RegExp(`<FormRow label=\\{${T}\\)\\}`, 'g'))].map((m) => pair(m) as [string, string]);
            const form = FILTER_FORMS[key];
            const labels = (form?.fields ?? []).filter((f) => f.kind !== 'note').map((f) => [(f.label as Msg)[0], (f.label as Msg)[1]]);
            // The phone's list replaces the web's "(comma-separated)" box, so that row says its
            // words without the suffix: under the web's own key for the shorter words when the
            // dictionary has one (the box's aria-label), else under a mobile.* key. Every other
            // row is the web's key, word for word.
            const asPhone = ([k, english]: [string, string]) => {
                const plain = english.replace(' (comma-separated)', '');
                return plain === english ? [k, english] : ['<its own key>', plain];
            };
            // A row that dropped the suffix: its key is a mobile.* key or one whose dictionary words are the shorter ones.
            const keyed = labels.map(([k, english], i) => (webLabels[i]?.[1].includes(' (comma-separated)') && (k?.startsWith('mobile.') || client.get(k as string) === english) ? '<its own key>' : k));
            expect(labels.map(([, english], i) => [keyed[i], english])).toEqual(webLabels.map(asPhone));
            const title = pair(new RegExp(`FilterShell title=\\{${T}\\)\\}`).exec(src) ?? new RegExp(`sectionHeaderClass\\(\\)\\}>\\{${T}\\)\\}<`).exec(src));
            expect([form?.title[0], form?.title[1]]).toEqual(title);
        },
    );
});

describe('the webhook panel, evaluated from the web’s source', () => {
    const web = loadWebModule<{ buildCurlSnippet: typeof buildCurlSnippet; maskSecret: typeof maskSecret }>(
        'components/automation/Builder/webhooks/webhookExamples.ts',
    );

    it.each([
        ['https://h.example/api/automation/webhook/abc', 'k3y'],
        ["https://h.example/webhook/it's", "has'quote"],
    ])('builds the same signed cURL command for %s', (url, secret) => {
        expect(buildCurlSnippet(url, secret)).toBe(web.buildCurlSnippet(url, secret));
    });

    it.each(['', 'short', '12345678', 'abcdefghijklmnop'])('masks %j the same way', (secret) => {
        expect(maskSecret(secret)).toBe(web.maskSecret(secret));
    });
});
