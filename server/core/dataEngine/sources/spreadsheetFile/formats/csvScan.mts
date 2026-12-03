/**
 * RFC-4180 records one at a time, in file order (csv.js reads and edits with it, bulkRead.mts
 * streams a whole file through it): each with its fields and the span of its original text
 * (`end` past the record's own line ending, none on a last record the file did not terminate).
 * A field may be wrapped in double quotes, a wrapped field may hold the delimiter or line breaks,
 * a doubled quote is a literal one. Nothing but the current record is held, so a caller that
 * streams the records keeps memory bounded.
 */

const QUOTE = '"';

export function* scanRecords(text: string, delimiter: string): Generator<{ start: number; end: number; fields: string[] }> {
    let fields: string[] = [];
    let field = '';
    let quoted = false;
    let recStart = 0;
    const n = text.length;
    for (let i = 0; i < n; i += 1) {
        const ch = text[i];
        if (quoted) {
            if (ch !== QUOTE) { field += ch; continue; }
            if (text[i + 1] === QUOTE) { field += QUOTE; i += 1; continue; }
            quoted = false;
            continue;
        }
        if (ch === QUOTE && field === '') { quoted = true; continue; }
        if (ch === delimiter) { fields.push(field); field = ''; continue; }
        if (ch === '\r' || ch === '\n') {
            const end = (ch === '\r' && text[i + 1] === '\n') ? i + 2 : i + 1;
            fields.push(field);
            yield { start: recStart, end, fields };
            fields = [];
            field = '';
            recStart = end;
            i = end - 1;
            continue;
        }
        field += ch;
    }
    if (recStart < n) {                                    // a last record without a line ending
        fields.push(field);
        yield { start: recStart, end: n, fields };
    }
}
