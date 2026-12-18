/** Mail is data. Never load resources, execute markup or return quoted history as new rows. */
import { load } from 'cheerio';

const MAX_BODY = 1_000_000;
const MAX_ROWS = 500;
const MAX_TEXT = 60_000;
const MAX_COLS = 64;
const compact = (s: string) => s.replace(/\s+/gu, ' ').trim();

function quoteStart(s: string) {
    // Outlook also sends a styled paragraph with four headers and no quote container.
    const marker = /(?:^|\n)[ \t]*(?:-{2,}\s*(?:original message|oorspronkelijk bericht)\s*-{2,}|(?:on|op) [^\n]{1,350}(?:wrote|schreef):|>)/im.exec(s);
    const header = /(?:^|\n)[ \t]*(?:from|van):[^\n]{0,400}\s+(?:sent|verzonden):[\s\S]{1,800}?(?:subject|onderwerp):/im.exec(s);
    return Math.min(marker?.index ?? s.length, header?.index ?? s.length);
}

type Row = { table: number; row: number; cells: string[] };
type Mail = { body_html?: unknown; body_text?: unknown; snippet?: unknown };

export function messageContent(mail: Mail) {
    const html = typeof mail.body_html === 'string' ? mail.body_html.trim() : '';
    const plain = typeof mail.body_text === 'string' ? mail.body_text.trim() : '';
    const rows: Row[] = [];
    let quoted = false;
    let partial = !(html || plain);
    let text = plain || String(mail.snippet || '');
    if (html.length > MAX_BODY || (!html && text.length > MAX_BODY)) {
        return { text: '', rows, quoted, partial: true, reason: 'body_limit' };
    }
    if (html) {
        const $ = load(html);
        $('script,style,noscript,template,head,iframe,object,svg,[hidden],[aria-hidden="true"],.gmail_signature,#Signature,[data-smartmail="gmail_signature"]').remove();
        $('[style]').filter((_, el) => /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test($(el).attr('style') || '')).remove();
        // Keep only content preceding the first explicit quote, including in nested wrappers.
        const quote = $('blockquote, .gmail_quote, .yahoo_quoted, #divRplyFwdMsg, #appendonsend, [id$="_divRplyFwdMsg"]').first();
        if (quote.length) {
            quoted = true;
            quote.parents().addBack().each((_, el) => { $(el).nextAll().remove(); });
            quote.remove();
        }
        $('br').replaceWith('\n');
        $('p,div,tr,li,hr').before('\n').after('\n');
        $('td,th').after('\t');
        // Insert non-executable row tokens; cut the whole text once so a quoted table is
        // excluded even when the mail client stripped its enclosing blockquote.
        const marks: Row[] = [];
        const token = '\uE000';
        $('body').find('*').addBack().contents().each((_, el) => {
            if (el.type === 'text') el.data = el.data.replaceAll(token, '');
        });
        let remaining = MAX_TEXT;
        $('table').each((index, table) => {
            let number = 0;
            $(table).children('thead,tbody,tfoot').children('tr').add($(table).children('tr')).each((_, tr) => {
                if ($(tr).find('table').length) return;
                const cols = $(tr).children('th,td');
                if (!cols.length) return;
                if (marks.length >= MAX_ROWS || cols.length > MAX_COLS || remaining <= 0) { partial = true; return; }
                const cells = cols.toArray().map(c => compact($(c).text()));
                if (cells.every(v => !v)) return;
                remaining -= cells.join(' ').length;
                if (remaining < 0) { partial = true; return; }
                if (cols.is('[rowspan]:not([rowspan="1"]),[colspan]:not([colspan="1"])')) partial = true;
                $(tr).before(token + marks.length + token + '\n');
                marks.push({ table: index + 1, row: ++number, cells });
            });
        });
        text = $('body').text().replaceAll('\u00a0', ' ');
        const end = quoteStart(text);
        quoted ||= end < text.length;
        text = text.slice(0, end).replace(/\uE000(\d+)\uE000/g, (_, key) => {
            const row = marks[Number(key)];
            if (row) rows.push(row);
            return '';
        });
    } else {
        const end = quoteStart(text);
        quoted = end < text.length;
        text = text.slice(0, end);
    }
    text = text.split(/\r?\n/).map(compact).filter(Boolean).join('\n');
    return { text: text.slice(0, MAX_TEXT), rows, quoted, partial: partial || text.length > MAX_TEXT };
}

type Attachment = { id: string; filename: string; size?: number };
export function describeMessage(id: string, mail: Mail, attachments: Attachment[]) {
    const files = attachments.map(row => ({ rowId: row.id, name: String(row.filename || ''), size: row.size ?? null }));
    const byName = new Map<string, string[]>();
    for (const file of files) {
        const key = file.name.trim().normalize('NFC').toLowerCase();
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key)?.push(file.rowId);
    }
    const conflicts = [...byName.values()].filter(ids => ids.length > 1);
    return { id, ...messageContent(mail), files, conflicts };
}
