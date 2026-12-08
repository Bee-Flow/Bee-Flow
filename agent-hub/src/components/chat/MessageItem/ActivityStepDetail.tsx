import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { hostOf } from './activityModel';
import { sourcesOfEntry } from './activitySteps';
import type { Row } from './activitySteps';
import { detailPayload, type ToolEntry } from './chatToolCallDisplay';
import { askedFor } from './stepAsked';
import { askedLines, readableResult, storedSummary, type ReadableResult } from './toolDetailText';
import { isStudioBuilder } from '@/components/admin/Studio/studioNav';
import { useOptionalSession } from '@/authedApp/SessionContext';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * Behind a step's chevron in the chat's step list (./ChatActivity.tsx): what was asked and what came back, in
 * words; then, for who builds in Studio, the raw input and result of that one step behind a click.
 */
interface StepDetailProps {
    row: Row;
    entry: ToolEntry;
    result: unknown;
    t: TranslateFn;
}

/**
 * Bounded at the size the server lets a tool result reach the model
 * (MAX_TOOL_CONTENT_BYTES in server/core/agentRuntime/toolRound/toolContent.js),
 * so the pane shows everything the agent read and a cut here means it was cut
 * there too. The pane scrolls.
 */
const RESULT_MAX = 128 * 1024;
function renderPayloadPart(value: { query?: string; path?: string; to?: string; error?: string; skill_ids?: string[] } | null) {
    if (value == null) return null;
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    return text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}…` : text;
}

const LABEL = 'text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-subtle)]';

/** Behind a step's chevron: the reason it failed, what was asked and what came back in words, then the payload for who wants it. */
export default function StepDetail({ row, entry, result, t }: StepDetailProps) {
    const payload = detailPayload(entry, result);
    const running = row.status === 'running';
    const asked = askedFor(entry.name, payload.args, t) ?? askedLines(payload.args, t);
    const sources = sourcesOfEntry(entry);
    // The names the server kept with the step read the same live and after a reload; the result's own words are
    // there only while the message is live. A search's result is its pages, not the markdown the model read.
    const came = running || sources.length > 0 ? null : cameBack(entry, payload.result);
    const argsText = renderPayloadPart(payload.args);
    const resultText = running ? null : renderPayloadPart(payload.result);
    const stayedFailed = row.status === 'failed';
    return (
        <div className="ml-9 mr-2 mb-2 mt-0.5 flex flex-col gap-2.5" data-testid="chat-activity-detail">
            {row.error && (
                <div className={`rounded-[var(--ui-radius-md)] px-2.5 py-1.5 ${stayedFailed ? '[background:color-mix(in_srgb,var(--warning)_10%,transparent)] text-[var(--ui-text)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]'}`}>
                    {row.error}
                </div>
            )}
            {asked.length > 0 && (
                <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5" data-testid="chat-activity-asked">
                    {asked.map(({ label, value }) => (
                        <div key={label} className="contents">
                            <dt className="text-[var(--ui-text-subtle)]">{label}</dt>
                            <dd className="m-0 min-w-0 break-words text-[var(--ui-text)]">{value}</dd>
                        </div>
                    ))}
                </dl>
            )}
            {!row.error && sources.length > 0 && (
                <div data-testid="chat-activity-sources">
                    <div className={`${LABEL} mb-1`}>{t('chat_steps.came_back', 'What came back')}</div>
                    <ul className="m-0 list-none p-0">
                        {sources.map((source) => (
                            <li key={source.url} className="truncate">
                                <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-[var(--ui-text)] underline-offset-2 hover:underline">{source.title || hostOf(source.url)}</a>
                                <span className="ml-1.5 text-[var(--ui-text-subtle)]">{hostOf(source.url)}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {came && !row.error && <CameBack came={came} t={t} />}
            <Technical argsText={argsText} resultText={resultText} t={t} />
        </div>
    );
}

/** What came back, in words: the names the step kept, else what the live result (or an older row's preview) reads as. */
function cameBack(entry: ToolEntry, result: unknown): ReadableResult {
    const read = readableResult(result);
    const stored = storedSummary(entry.summary);
    // A stored row's result is the cut start of its JSON: with the names kept, that fragment adds nothing.
    return stored ? { text: typeof result === 'string' ? null : read.text, items: stored, empty: false } : read;
}

/** What came back, in words: the names of what it listed and its text. Nothing when the result holds neither. */
function CameBack({ came, t }: { came: ReadableResult; t: TranslateFn }) {
    if (came.empty) return null;
    const rest = came.items ? came.items.total - came.items.names.length : 0;
    return (
        <div data-testid="chat-activity-came">
            <div className={`${LABEL} mb-1`}>{t('chat_steps.came_back', 'What came back')}</div>
            {came.items && (
                <ul className="m-0 mb-1 list-none p-0 text-[var(--ui-text)]">
                    {came.items.names.map((name, n) => <li key={n} className="truncate">{name}</li>)}
                    {rest > 0 && <li className="text-[var(--ui-text-subtle)]">{t('chat_steps.and_more', 'and {count} more', { count: rest })}</li>}
                </ul>
            )}
            {came.text && (
                <div className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-[var(--ui-text)]">{came.text}</div>
            )}
        </div>
    );
}

/** The raw input and result of THIS step, behind one click, closed every time: for whoever builds in Studio. */
function Technical({ argsText, resultText, t }: { argsText: string | null; resultText: string | null; t: TranslateFn }) {
    const [technical, setTechnical] = useState(false);
    // A member reads the plain lines above and never the payload.
    const builds = isStudioBuilder(useOptionalSession()?.user);
    if (!builds || (!argsText && !resultText)) return null;
    return (
        <div>
            <button type="button" onClick={() => setTechnical(!technical)} aria-expanded={technical} data-testid="chat-activity-technical"
                className={`${LABEL} inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]`}>
                <ChevronRight size={11} className={`transition-transform ${technical ? 'rotate-90' : ''}`} aria-hidden="true" />
                {t('chat_steps.technical_show', 'Show technical details')}
            </button>
            {technical && (
                <div className="mt-1.5 flex flex-col gap-1.5">
                    {argsText && <PayloadBlock label={t('chat.act.input', 'Input')} text={argsText} />}
                    {resultText && <PayloadBlock label={t('chat.act.result', 'Result')} text={resultText} />}
                </div>
            )}
        </div>
    );
}

interface PayloadBlockProps {
    label: string;
    text: string;
}

function PayloadBlock({ label, text }: PayloadBlockProps) {
    return (
        <div>
            <div className={`${LABEL} mb-0.5`}>{label}</div>
            <pre className="m-0 max-h-60 overflow-auto whitespace-pre-wrap rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-2 text-[length:var(--ui-text-xs)] text-[var(--ui-text)]">
                {text}
            </pre>
        </div>
    );
}
