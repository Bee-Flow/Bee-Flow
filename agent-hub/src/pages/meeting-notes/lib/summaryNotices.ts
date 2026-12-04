import type { TranslateFn } from '@/hooks/useTranslation';

/** The pipeline's notices that lead a stored summary (server: buildPipelineNotices, summaryFailedNotice). */
type NoticeCode =
    | 'artifacts_failed' | 'summary_failed' | 'summary_failed_kept' | 'stopped_early' | 'multi_part'
    | 'voiceprint_failed' | 'voiceprint_truncated' | 'provider_fallback';

export interface SummaryNotice {
    code: NoticeCode | null;
    /** The stored line, without its mark: shown as it is when the code is unknown. */
    text: string;
    tone: 'warning' | 'info';
    params: Record<string, string>;
}

const WARN = '⚠️';
const INFO = 'ℹ️';

/** Which notice a stored line is, in either language it was written in. Plain string checks. */
function codeOf(line: string): NoticeCode | null {
    const l = line.toLowerCase();
    const has = (...parts: string[]) => parts.some((p) => l.includes(p));
    if (has('actiepunten, besluiten en vragen', 'action items, decisions and questions')) return 'artifacts_failed';
    if (has('nieuwe samenvatting is niet gelukt', 'writing a new summary failed')) return 'summary_failed_kept';
    if (has('schrijven van de samenvatting is niet gelukt', 'writing the summary failed')) return 'summary_failed';
    if (has('voortijdig gestopt', 'stopped early')) return 'stopped_early';
    if (has('delen opgenomen', 'recorded in ')) return 'multi_part';
    if (has('stemherkenning', 'voice recognition')) return 'voiceprint_failed';
    if (has('stemprofielen', 'voice profiles')) return 'voiceprint_truncated';
    if (has('lokale transcriptie kon', 'local transcription couldn')) return 'provider_fallback';
    return null;
}

/** The first run of digits and colons ("12:34"), or the first number. */
function firstToken(line: string, colon: boolean): string {
    let out = '';
    for (const ch of line) {
        const ok = (ch >= '0' && ch <= '9') || (colon && ch === ':' && out.length > 0);
        if (ok) out += ch;
        else if (out) break;
    }
    return out.endsWith(':') ? out.slice(0, -1) : out;
}

/** The engine named after "via " up to the sentence end. */
function viaName(line: string): string {
    const at = line.toLowerCase().lastIndexOf(' via ');
    if (at < 0) return '';
    const rest = line.slice(at + 5);
    const end = rest.search(/[;.]/);
    return (end < 0 ? rest : rest.slice(0, end)).trim();
}

/**
 * Split a stored summary into the notice lines the pipeline put at its top
 * (marked ⚠️ or ℹ️) and the summary itself, the way the server reads it
 * (usecases/transcriptions/noteText.mts leadingNotices).
 */
export function splitSummaryNotices(summary: string | null | undefined): { notices: SummaryNotice[]; body: string } {
    const lines = typeof summary === 'string' ? summary.split('\n') : [];
    const notices: SummaryNotice[] = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i].trim();
        const tone = line.startsWith(WARN) ? 'warning' : line.startsWith(INFO) ? 'info' : null;
        if (!tone) break;
        const text = line.slice(tone === 'warning' ? WARN.length : INFO.length).trim();
        const code = codeOf(text);
        const params: Record<string, string> = {};
        if (code === 'stopped_early') params.at = firstToken(text, true);
        if (code === 'multi_part') params.parts = firstToken(text, false);
        if (code === 'provider_fallback') params.engine = viaName(text);
        notices.push({ code, text, tone, params });
        i += 1;
    }
    return { notices, body: lines.slice(i).join('\n').trim() };
}

/** The words a summary may open with as its own title, in lower case: the page already has that heading. */
const SUMMARY_TITLES = new Set(['summary', 'samenvatting', 'zusammenfassung', 'résumé', 'resumen', 'meeting summary', 'vergadersamenvatting']);

/**
 * The summary without a first line that is only the word "Summary" as a markdown heading (a template often writes
 * one): the section above it is already called that, and two headings in a row read as a mistake.
 */
export function withoutRepeatedTitle(body: string, ownTitle = ''): string {
    const lines = body.split('\n');
    const first = lines[0]?.trim() ?? '';
    if (!first.startsWith('#')) return body;
    const text = first.replace(/^#+/, '').trim().replace(/[:*_]+$/, '').replace(/^\*+/, '').trim().toLowerCase();
    if (!SUMMARY_TITLES.has(text) && text !== ownTitle.trim().toLowerCase()) return body;
    return lines.slice(1).join('\n').trim();
}

/** A notice in the reader's language, naming the button by its real label. */
export function noticeText(t: TranslateFn, n: SummaryNotice): string {
    const button = t('meeting_notes.regenerate', 'Regenerate');
    switch (n.code) {
        case 'artifacts_failed': return t('meeting_notes.notice_artifacts_failed', 'The action items, decisions and questions could not be worked out for this recording; what was there is kept. Use "{button}" to try again.', { button });
        case 'summary_failed_kept': return t('meeting_notes.notice_summary_failed_kept', 'A new summary could not be written; the previous one is kept. Use "{button}" to try again.', { button });
        case 'summary_failed': return t('meeting_notes.notice_summary_failed', 'The summary could not be written. Use "{button}" to try again.', { button });
        case 'stopped_early': return t('meeting_notes.notice_stopped_early', 'Transcription stopped early at {at}; the rest of the recording is missing.', { at: n.params.at || '?' });
        case 'multi_part': return t('meeting_notes.notice_multi_part', 'This meeting was recorded in {parts} parts; this note covers one of them.', { parts: n.params.parts || '2' });
        case 'voiceprint_failed': return t('meeting_notes.notice_voiceprint_failed', 'Automatic voice recognition did not work for this recording; speakers were recognised from the conversation instead.');
        case 'voiceprint_truncated': return t('meeting_notes.notice_voiceprint_truncated', 'Your organisation has more than 50 voice profiles; the 50 most likely were used for this recording.');
        case 'provider_fallback': return t('meeting_notes.notice_provider_fallback', 'Local transcription could not handle this recording, so another transcription service was used.');
        default: return n.text;
    }
}
