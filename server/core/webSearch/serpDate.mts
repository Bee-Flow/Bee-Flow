/**
 * The date a search engine shows with a hit, as a calendar day: its own wording ("3 days ago", "30 nov. 2026") read
 * in English and Dutch. Pure; used by ./searchCard.mts for the date of a source.
 *
 *   serpDateToIso(text, now)   yyyy-mm-dd, or null when the text is not a date this reads
 *   DATE_TEXT_MAX              longer text is not a date
 */

export const DATE_TEXT_MAX = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

function isoDay(t: number): string {
    return new Date(t).toISOString().slice(0, 10);
}

const MONTHS: Readonly<Record<string, number>> = Object.freeze({
    jan: 1, feb: 2, mar: 3, mrt: 3, maa: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, okt: 10, nov: 11, dec: 12,
});
const UNIT_MS: Readonly<Record<string, number>> = Object.freeze({
    second: 1000, seconde: 1000, seconden: 1000, minute: 60000, minuut: 60000, minuten: 60000, min: 60000, mins: 60000,
    hour: 3600000, uur: 3600000, day: DAY_MS, dag: DAY_MS, dagen: DAY_MS, week: 7 * DAY_MS, weken: 7 * DAY_MS,
});

function relativeDate(words: string[], now: Date): string | null {
    const [count, rawUnit, tail] = words;
    if (words.length !== 3 || !(tail === 'ago' || tail === 'geleden') || !/^\d{1,3}$/.test(count)) return null;
    const n = Number(count);
    const unit = rawUnit.endsWith('s') && !(rawUnit in UNIT_MS) ? rawUnit.slice(0, -1) : rawUnit;
    if (unit in UNIT_MS) return isoDay(now.getTime() - n * UNIT_MS[unit]);
    const months = unit === 'month' || unit === 'maand' || unit === 'maanden' ? n : unit === 'year' || unit === 'jaar' || unit === 'jaren' ? n * 12 : 0;
    if (!months) return null;
    const d = new Date(now.getTime());
    d.setUTCMonth(d.getUTCMonth() - months);
    return isoDay(d.getTime());
}

function calendarDay(year: number, month: number, day: number): string | null {
    if (!year || !month || !day || year < 1990 || year > 2100 || month > 12) return null;
    const t = Date.UTC(year, month - 1, day);
    return new Date(t).getUTCDate() === day ? isoDay(t) : null;
}

function absoluteDate(words: string[]): string | null {
    let year = 0;
    let month = 0;
    let day = 0;
    for (const w of words) {
        if (/^\d{4}$/.test(w)) year = Number(w);
        else if (/^\d{1,2}$/.test(w)) day = Number(w);
        else if (/^[a-z]{3,}$/.test(w) && MONTHS[w.slice(0, 3)]) month = MONTHS[w.slice(0, 3)];
        else return null;
    }
    return calendarDay(year, month, day);
}

/** Google's date text as yyyy-mm-dd: "3 days ago", "3 dagen geleden", "Nov 30, 2026", "30 nov. 2026", "2026-11-30"; else null. */
export function serpDateToIso(raw: unknown, now: Date = new Date()): string | null {
    const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!value || value.length > DATE_TEXT_MAX) return null;
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (iso) return calendarDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    const words = value.split(/[\s,.]+/).filter(Boolean);
    return relativeDate(words, now) ?? absoluteDate(words);
}
