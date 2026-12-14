/**
 * Shift only declared date columns of an opted-in example, keeping its weekdays
 * and intervals intact. The definition and template hashes stay independent of
 * the date on which a person installs them.
 */
type Row = Record<string, unknown>;
type Model = { tables: Array<{ id: string; fields: Array<{ key: string; type: string }> }> };

function calendarDate(iso: unknown) {
    if (typeof iso !== 'string' || iso.length !== 10) return null;
    const time = Date.parse(iso + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso ? time : null;
}

function monday(time: number) {
    return time - ((new Date(time).getUTCDay() + 6) % 7) * 86400000;
}

export function dateSeedRows(seed: Record<string, Row[]>, model: Model, anchor: string, today: string) {
    const start = calendarDate(anchor);
    const end = calendarDate(today);
    if (start === null || end === null) return seed;
    const offset = monday(end) - monday(start);
    const next = { ...seed };
    for (const table of model.tables) {
        const dates = table.fields.filter(field => field.type === 'date').map(field => field.key);
        if (!dates.length || !Array.isArray(seed[table.id])) continue;
        next[table.id] = seed[table.id].map(row => {
            const shifted = { ...row };
            for (const field of dates) {
                const value = calendarDate(row[field]);
                if (value !== null) shifted[field] = new Date(value + offset).toISOString().slice(0, 10);
            }
            return shifted;
        });
    }
    return next;
}
