import { Check, ChevronRight, ListChecks, Loader2, Minus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { groupSteps, runTitle } from './activityGroups';
import { askedFor } from './stepAsked';
import { recoveredSteps } from './stepRecovery';
import { describeChatTool, detailPayload, resultFor, stepFileOf, visibleToolHistory, type ToolEntry } from './chatToolCallDisplay';
import { askedLines, readableResult } from './toolDetailText';
import { setTechnicalDetails, useTechnicalDetails } from './toolDetailPref';
import { isStudioBuilder } from '@/components/admin/Studio/studioNav';
import { useOptionalSession } from '@/authedApp/SessionContext';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { getToolIcon, toolNameToCatalogId } from '@/utils/helpers';
import { resolveIntegrationFromTool } from '@/utils/integrationIcons';
import IntegrationLogo from '../../automation/Builder/flow/nodes/IntegrationLogo';
import AppEmoji from '../../icons/AppEmoji';

/**
 * What the assistant did for this answer, while it is doing it — the chat's
 * sibling of automation/Builder/chat/BuilderActivity.jsx and
 * AppStudio/chat/AppBuilderActivity.jsx.
 *
 * Before this card the same stream was told three different ways: a single
 * italic line before any text arrived (ActivityIndicator), a pill plus a
 * column of grey ticks once text had started (ToolOutput.renderToolCall),
 * and after the turn a list folded away behind two clicks in "How I got this
 * answer". Three shapes for one story, none of them the shape the builders
 * one tab over use for exactly the same thing. This is that shape: the same
 * StepBadge, rail and `<details>` per row, so a person who has watched a
 * automation being built recognises a search being run.
 *
 * WHAT DIFFERS FROM THE BUILDERS, AND WHY.
 *
 * The tile is the tool's own icon — the app's logo for an integration
 * (Gmail, Nextcloud Files), the catalog emoji otherwise — because a chat tool
 * has no step family to be tinted by, and the logo is what the Apps panel
 * and the old timeline already showed for it.
 *
 * No durations, as in the builders: the steps say what was done, and a
 * person reading an answer has no use for "308ms" beside a step or the sum
 * in the header (the answer's trace keeps the timing for whoever looks).
 *
 * Failure is read off the result (chatToolCallDisplay.errorOf), since the
 * stream marks nothing as failed: a guard refusal or an `{ error }` result
 * gets the warning glyph and its reason in words, without a click.
 *
 * The card stays after the turn, as the builders' do — the tools are the
 * story of the answer, not debugging output.
 *
 * FOR A MEMBER, NOT A DEVELOPER. It is a quiet list, no box:
 * one line per step, and for one step that line alone. A list folds to its
 * count once the turn has finished. Opening a step says in words what was asked and
 * what came back (toolDetailText.ts); the raw input and result are one click
 * further, under "Technical details", and whoever opens those once keeps them
 * open (toolDetailPref.ts).
 */
interface ToolMessage {
    isStreaming?: boolean;
    toolHistory?: unknown;
    toolResults?: unknown;
}

interface ChatActivityProps {
    msg: ToolMessage | null;
    sessionSkills?: { id: string; name: string; order: number }[];
    t?: TranslateFn | null;
}

export default function ChatActivity({ msg, sessionSkills = [], t: tProp = null }: ChatActivityProps) {
    const { t: tHook, resolvedLocale } = useTranslation();
    const t = tProp || tHook;
    const entries = visibleToolHistory(msg);
    if (entries.length === 0) return null;

    const streaming = !!(msg as ToolMessage).isStreaming;
    const results = entries.map((_, i) => resultFor(msg, i));
    const english = !resolvedLocale || resolvedLocale.toLowerCase().startsWith('en');
    const described = entries.map((entry, i) => describeChatTool(entry, { t, sessionSkills, result: results[i], streaming, english }));
    // A refused call the assistant then did successfully is not a failure: it reads as done, after a second try.
    const recovered = recoveredSteps(entries.map(e => e.name), described.map(r => r.status), entries.map((e, i) => stepFileOf(e, results[i])));
    // While the turn runs, a failed step is not yet a failure: the assistant may still try another way. It stays
    // folded and quiet; only what the finished turn left failed opens and is counted.
    const rows = described.map((r, i): Row => {
        if (recovered.has(i)) return { ...r, status: 'done', error: null, outcome: t('chat_file_steps.after_retry', 'after a second try') };
        if (streaming && r.status === 'failed') return { ...r, status: 'retrying', outcome: t('chat_steps.retrying', 'trying another way') };
        return r;
    });
    const failed = rows.filter(r => r.status === 'failed').length;

    // One finished step that went well is its own line: a header would only count it.
    const bare = !streaming && rows.length === 1 && failed === 0;
    return (
        <div className="mt-1.5 mb-2 w-full max-w-3xl text-[length:var(--ui-text-sm)]" data-testid="chat-activity" data-running={streaming ? '' : undefined}>
            {bare
                ? <ActivityRow row={rows[0]} entry={entries[0]} result={results[0]} t={t} />
                : <ActivityList rows={rows} entries={entries} results={results} streaming={streaming} failed={failed} t={t} />}
        </div>
    );
}

/** A step as the list shows it: described, or still being retried while the turn runs. */
type Row = Omit<ReturnType<typeof describeChatTool>, 'status'> & { status: ReturnType<typeof describeChatTool>['status'] | 'retrying' };

interface ActivityListProps {
    rows: Row[];
    entries: ToolEntry[];
    results: unknown[];
    streaming: boolean;
    failed: number;
    t: TranslateFn;
}

/**
 * The header (what is happening, how many steps) and under it the steps. Open while the turn runs, folded
 * once it has finished. A choice the person makes holds for the phase it was made in: one made while the turn runs
 * lasts until the turn ends, then the list folds once; one made after the turn stays.
 */
function ActivityList({ rows, entries, results, streaming, failed, t }: ActivityListProps) {
    const [chosen, setChosen] = useState<{ open: boolean; streaming: boolean } | null>(null);
    const open = chosen && chosen.streaming === streaming ? chosen.open : streaming;
    const count = rows.length === 1 ? t('chat_steps.count_one', '1 step') : t('chat_steps.count_other', '{count} steps', { count: rows.length });
    const firstFailed = rows.find(r => r.status === 'failed');
    const firstReason = firstFailed ? firstFailed.error || firstFailed.title : '';
    const header = (
        <>
            {streaming
                ? <Loader2 size={14} className="flex-shrink-0 animate-spin motion-reduce:animate-none text-[var(--ui-text-muted)]" />
                : <ListChecks size={14} className="flex-shrink-0" />}
            <span className="whitespace-nowrap font-medium">{streaming ? t('chat.act.working', 'Working') : t('chat_file_steps.title', 'What I did')}</span>
            <span className="whitespace-nowrap text-[var(--ui-text-subtle)]">{count}</span>
            {failed > 0 && (
                <span className="flex items-center gap-1 whitespace-nowrap text-[var(--warning)]">
                    <TriangleAlert size={12} />
                    {t('chat.act.failed_count', '{n} failed', { n: failed })}
                </span>
            )}
            {/* Folded, the count alone said nothing: the first failed step's reason in plain words beside it. */}
            {failed > 0 && !open && firstReason && (
                <span className="min-w-0 truncate text-[var(--ui-text-subtle)]" data-testid="chat-activity-failed-reason" title={firstReason}>{firstReason}</span>
            )}
        </>
    );
    const HEADER = 'flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2 py-1 text-[var(--ui-text-muted)]';
    return (
        <>
            <button type="button" onClick={() => setChosen({ open: !open, streaming })} aria-expanded={open} data-testid="chat-activity-fold"
                className={`${HEADER} rounded-[var(--ui-radius-md)] hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]`}>
                {header}
                <ChevronRight size={12} className={`flex-shrink-0 opacity-60 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
            </button>
            {open && (
                <div className="flex flex-col">
                    {groupSteps(entries.map(e => e.name), rows.map(r => r.status)).map((group) => (group.kind === 'one'
                        ? <ActivityRow key={group.index} row={rows[group.index]} entry={entries[group.index]} result={results[group.index]} t={t} />
                        : <RunRow key={group.indices[0]} name={group.name} indices={group.indices} rows={rows} entries={entries} results={results} t={t} />))}
                </div>
            )}
        </>
    );
}

/** A run of the same image step as one line ("Cropped 9 images") that opens to its steps. */
function RunRow({ name, indices, rows, entries, results, t }: Omit<ActivityListProps, 'streaming' | 'failed'> & { name: string; indices: number[] }) {
    const [open, setOpen] = useState(false);
    return (
        <div data-testid="chat-activity-run">
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
                className="flex w-full items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 text-left hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">
                <ToolTile name={name} failed={false} />
                <span className="min-w-0 flex-1 font-medium text-[var(--ui-text)]">{runTitle(name, indices.length, t)}</span>
                <StatusGlyph status="done" />
                <ChevronRight size={12} className={`flex-shrink-0 opacity-40 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
            </button>
            {open && (
                <div className="ml-4 flex flex-col">
                    {indices.map(i => <ActivityRow key={i} row={rows[i]} entry={entries[i]} result={results[i]} t={t} />)}
                </div>
            )}
        </div>
    );
}

/** The 22px tile: the app's logo when the tool belongs to one, else the catalog emoji. */
interface ToolTileProps {
    name?: string | null;
    failed: boolean;
}

/** Steps that wear another step's tile: a crop is image work, like making an image. */
const TILE_OF: Record<string, string> = { crop_image: 'generate_image' };

function ToolTile({ name: tool, failed }: ToolTileProps) {
    const name = tool && Object.hasOwn(TILE_OF, tool) ? TILE_OF[tool] : tool;
    const integrationId = resolveIntegrationFromTool(name);
    const style = {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        width: 22, height: 22, borderRadius: 7,
        background: failed
            ? 'color-mix(in srgb, var(--warning) 14%, transparent)'
            : 'var(--bg-tertiary)',
        color: failed ? 'var(--warning)' : 'var(--text-secondary)',
    };
    return (
        <span style={style} aria-hidden="true">
            {integrationId
                ? <IntegrationLogo integrationId={integrationId} size={14} fallback={<AppEmoji id={toolNameToCatalogId(name)} default={getToolIcon(name)} className="text-[12px] leading-none" />} />
                : <AppEmoji id={toolNameToCatalogId(name)} default={getToolIcon(name)} className="text-[12px] leading-none" />}
        </span>
    );
}

interface StatusGlyphProps {
    status: string;
}

function StatusGlyph({ status }: StatusGlyphProps) {
    if (status === 'running') return <Loader2 size={12} className="flex-shrink-0 animate-spin motion-reduce:animate-none text-[var(--accent-primary)]" />;
    if (status === 'failed') return <TriangleAlert size={12} className="flex-shrink-0 [color:var(--warning)]" />;
    if (status === 'interrupted' || status === 'empty' || status === 'steered' || status === 'retrying') return <Minus size={12} className="flex-shrink-0 text-[var(--text-tertiary)]" />;
    return <Check size={12} className="flex-shrink-0 text-emerald-500" />;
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

interface ActivityRowProps {
    row: Row;
    entry: ToolEntry;
    result: unknown;
    t: TranslateFn;
}

function ActivityRow({ row, entry, result, t }: ActivityRowProps) {
    const failed = row.status === 'failed';
    // A step that steered the assistant is one calm line: nothing to open, no arguments.
    if (row.status === 'steered') {
        return (
            <div className="bf-step-in flex items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5" data-testid="chat-activity-row" data-status={row.status}>
                <ToolTile name={entry.name} failed={false} />
                <span className="min-w-0 flex-1 truncate text-[var(--ui-text-subtle)]" title={row.title}>{row.title}</span>
                <StatusGlyph status={row.status} />
            </div>
        );
    }
    return (
        <details
            // `bf-step-in` fires on MOUNT only. Rows are keyed by index and the
            // history only grows, so only the newly arrived row animates.
            className="group/act bf-step-in"
            open={failed || undefined}
            data-testid="chat-activity-row"
            data-status={row.status}
        >
            <summary className="flex items-center gap-2 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-hover)]">
                <ToolTile name={entry.name} failed={failed} />
                <span className="min-w-0 flex-1 flex items-baseline gap-1.5">
                    <span className="min-w-0 truncate font-medium text-[var(--ui-text)]" title={row.title}>{row.title}</span>
                    {row.detail && (
                        <span className="min-w-0 shrink-[3] truncate text-[var(--ui-text-subtle)]" title={row.detail}>{row.detail}</span>
                    )}
                    {row.outcome && <span className="shrink-0 whitespace-nowrap text-[var(--ui-text-subtle)]">{row.outcome}</span>}
                </span>
                <StatusGlyph status={row.status} />
                <ChevronRight size={12} className="flex-shrink-0 opacity-40 transition-transform group-open/act:rotate-90" />
            </summary>
            <StepDetail row={row} entry={entry} result={result} t={t} />
        </details>
    );
}

const LABEL = 'text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-subtle)]';

/** Behind a step's chevron: the reason it failed, what was asked and what came back in words, then the payload for who wants it. */
function StepDetail({ row, entry, result, t }: ActivityRowProps) {
    const payload = detailPayload(entry, result);
    const running = row.status === 'running';
    const asked = askedFor(entry.name, payload.args, t) ?? askedLines(payload.args, t);
    const came = running ? null : readableResult(payload.result);
    const argsText = renderPayloadPart(payload.args);
    const resultText = running ? null : renderPayloadPart(payload.result);
    return (
        <div className="ml-9 mr-2 mb-2 mt-0.5 flex flex-col gap-2.5" data-testid="chat-activity-detail">
            {row.error && (
                <div className="rounded-[var(--ui-radius-md)] px-2.5 py-1.5 [background:color-mix(in_srgb,var(--warning)_10%,transparent)] text-[var(--ui-text)]">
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
            {came && !row.error && <CameBack came={came} t={t} />}
            <Technical argsText={argsText} resultText={resultText} t={t} />
        </div>
    );
}

/** What came back, in words: the names of what it listed and its text. Nothing when the result holds neither. */
function CameBack({ came, t }: { came: ReturnType<typeof readableResult>; t: TranslateFn }) {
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

/** The raw input and result, behind one click; the choice is kept (toolDetailPref.ts). */
function Technical({ argsText, resultText, t }: { argsText: string | null; resultText: string | null; t: TranslateFn }) {
    const technical = useTechnicalDetails();
    // The raw input and result are for whoever builds in Studio; a member reads the plain lines above.
    const builds = isStudioBuilder(useOptionalSession()?.user);
    if (!builds || (!argsText && !resultText)) return null;
    return (
        <div>
            <button type="button" onClick={() => setTechnicalDetails(!technical)} aria-expanded={technical} data-testid="chat-activity-technical"
                className={`${LABEL} inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]`}>
                <ChevronRight size={11} className={`transition-transform ${technical ? 'rotate-90' : ''}`} aria-hidden="true" />
                {t('chat_steps.technical', 'Technical details')}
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
