/**
 * Compare the actual web tokens with the phone's tones, words and icons.
 * Loading the web table also checks rows built with shared styles or spreads.
 * Standalone mobile checkouts can run the remaining tests without agent-hub.
 */
import fs from 'node:fs';
import path from 'node:path';

import { SKIP_REASONS, statusToken, type StatusTone } from './format';

jest.mock('lucide-react', () => new Proxy({}, { get: (_target, name) => (name === '__esModule' ? false : String(name)) }), { virtual: true });

interface WebToken {
    icon: string;
    labelKey: string;
    labelEn: string;
    solid: string;
    subtle: string;
    badge: string;
    cssVar: string | null;
}

type WebTable = { STATUS_TOKENS: Record<string, WebToken>; SKIP_REASONS: Record<string, string> };
const webPath = path.resolve(__dirname, '../../../../../agent-hub/src/components/shared/statusTokens/index.ts');
const web = fs.existsSync(webPath) ? jest.requireActual<WebTable>(webPath) : null;
const rows = Object.entries(web?.STATUS_TOKENS ?? {}).map(([key, token]) => ({ key, ...token }));
const describeIfWeb = web ? describe : describe.skip;

/** Lucide export name → icon file, from the package barrel (aliases included). */
function lucideFile(): (name: string) => string | undefined {
    const barrel = path.resolve(__dirname, '../../../../node_modules/lucide-react-native/dist/esm/lucide-react-native.mjs');
    const files = new Map<string, string>();
    for (const m of fs.readFileSync(barrel, 'utf8').matchAll(/export \{([^}]*)\} from '\.\/icons\/([a-z0-9-]+)\.mjs'/g)) {
        for (const part of (m[1] ?? '').split(',')) files.set(part.trim().replace(/^default as /, ''), m[2] as string);
    }
    return (name) => files.get(name);
}

describeIfWeb('the phone speaks the web app\'s status vocabulary', () => {
    it('covers the full web table, including both saved waits', () => {
        expect(rows.length).toBeGreaterThanOrEqual(15);
        expect(rows.map((r) => r.key)).toEqual(expect.arrayContaining(['nothing_to_do', 'awaiting_time', 'awaiting_callback', 'awaiting_form']));
    });

    it('knows every status the web app knows', () => {
        // `statusToken` degrades an unknown status to `idle`, so a row the
        // phone has never heard of shows up as a mismatched key rather than
        // as a crash — which is exactly how `pinned` went missing unnoticed.
        const missing = rows
            .filter((r) => statusToken(r.key).labelKey !== r.labelKey)
            .map((r) => `${r.key} → ${statusToken(r.key).labelKey}, expected ${r.labelKey}`);
        expect(missing).toEqual([]);
    });

    it('uses the same i18n key and the same English for each', () => {
        for (const row of rows) {
            const token = statusToken(row.key);
            expect([row.key, token.labelKey, token.labelEn]).toEqual([row.key, row.labelKey, row.labelEn]);
        }
    });

    it('maps the same three server aliases', () => {
        for (const [alias, canonical] of [
            ['failed', 'error'],
            ['awaiting_confirm', 'awaiting_approval'],
            ['paused_breakpoint', 'paused'],
        ] as const) {
            const web = rows.find((r) => r.key === canonical);
            expect([alias, statusToken(alias).labelKey]).toEqual([alias, web?.labelKey]);
        }
    });

    it('classifies every skip reason the same way', () => {
        expect(web?.SKIP_REASONS).toEqual({ ...SKIP_REASONS });
    });

    it('draws the same Lucide glyph for each', () => {
        const icons = Object.fromEntries(rows.map(({ key, icon }) => [key, icon]));
        const fileOf = lucideFile();
        expect(rows.filter((row) => !row.icon)).toEqual([]);
        const differ = Object.entries(icons)
            .filter(([key, icon]) => !fileOf(icon) || fileOf(icon) !== fileOf(statusToken(key).icon))
            .map(([key, icon]) => `${key}: web ${icon}, phone ${statusToken(key).icon}`);
        expect(differ).toEqual([]);
    });
});

/**
 * The intended colour correspondence, written down because it cannot be
 * derived: the web says `text-[var(--success-ink)]`, the phone says a tone
 * that the UI kit's tones.ts turns into a raw/ink pair (`theme.colors.success`
 * and `successInk`).
 *
 * `pinned` and its twin `edited` wore the accent while the phone's palette had
 * no `--pinned`; the palette is generated from the web's index.css now, so
 * they wear the web's cyan like everything else.
 */
const TONE_MAP: Record<string, { webToken: string; tone: StatusTone }> = {
    success: { webToken: '--success', tone: 'success' },
    error: { webToken: '--error', tone: 'error' },
    running: { webToken: '--type-ai', tone: 'ai' },
    queued: { webToken: '--text-tertiary', tone: 'neutral' },
    paused: { webToken: '--text-tertiary', tone: 'neutral' },
    cancelled: { webToken: '--text-tertiary', tone: 'neutral' },
    awaiting_approval: { webToken: '--warning', tone: 'warning' },
    awaiting_time: { webToken: '--warning', tone: 'warning' },
    awaiting_callback: { webToken: '--warning', tone: 'warning' },
    awaiting_form: { webToken: '--warning', tone: 'warning' },
    skipped: { webToken: '--text-tertiary', tone: 'neutral' },
    partial: { webToken: '--warning', tone: 'warning' },
    nothing_to_do: { webToken: '--warning', tone: 'warning' },
    handled_error: { webToken: '--warning', tone: 'warning' },
    pinned: { webToken: '--pinned', tone: 'pinned' },
    edited: { webToken: '--pinned', tone: 'pinned' },
    warning: { webToken: '--warning', tone: 'warning' },
    info: { webToken: '--type-ai', tone: 'ai' },
    idle: { webToken: '--text-tertiary', tone: 'neutral' },
};

describeIfWeb('the two clients paint the same statuses the same way', () => {
    it('has a recorded correspondence for every status', () => {
        expect(Object.keys(TONE_MAP).sort()).toEqual(rows.map((r) => r.key).sort());
    });

    for (const [key, { webToken, tone }] of Object.entries(TONE_MAP)) {
        it(`${key}: ${webToken} on the web, "${tone}" here`, () => {
            expect(statusToken(key).tone).toBe(tone);
            // The web row's own classes must still read that token, or the
            // mapping above is a description of something that changed.
            const row = web?.STATUS_TOKENS[key];
            const body = [row?.solid, row?.subtle, row?.badge, row?.cssVar].join(' ');
            expect([key, body.includes(`var(${webToken})`)]).toEqual([key, true]);
        });
    }
});
