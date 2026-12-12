/**
 * Times of a source that are written without a zone ("2026-12-11 10:00:00"): which instant they are
 * in the zone of the source. Pure, no imports: the readers of database sources and the freshness
 * measure both read them.
 */

export const ZONE_OK = /^[A-Za-z0-9_+\-/]{1,64}$/;

/** The instant a naive time ("2026-12-11 10:00:00") is in `zone`, as an ISO text. */
export function isoOfNaive(text: string, zone: string): string {
    const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?$/.exec(text.trim());
    if (!m) return text;
    const ms = m[7] ? Math.round(Number(m[7]) * 1000) : 0;
    const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0), ms);
    if (!ZONE_OK.test(zone) || zone === 'UTC') return new Date(asUtc).toISOString();
    // The zone's offset at that moment, found by asking what the wall clock reads there.
    const offsetAt = (t: number): number => {
        const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
        const p = (type: string) => Number(parts.find((x) => x.type === type)?.value);
        return Date.UTC(p('year'), p('month') - 1, p('day'), p('hour'), p('minute'), p('second')) - Math.floor(t / 1000) * 1000;
    };
    let guess = asUtc - offsetAt(asUtc);
    guess = asUtc - offsetAt(guess);
    return new Date(guess).toISOString();
}
