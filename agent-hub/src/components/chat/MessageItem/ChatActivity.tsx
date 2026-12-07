import { Check, ChevronRight, ListChecks, Loader2, Minus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import {
    currentStep, groupSteps, hostOf, problemLabels, problemsOf, settleSteps, stepKindOf, summaryClauses, webSourcesOf,
    type ActivityStep, type Problems, type StepStatus,
} from './activityModel';
import { messageSteps, sourcesOfEntry } from './activitySteps';
import { askedFor } from './stepAsked';
import { detailPayload, type describeChatTool, type ToolEntry } from './chatToolCallDisplay';
import { askedLines, readableResult, storedSummary, type ReadableResult } from './toolDetailText';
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
 * FOR A MEMBER, NOT A DEVELOPER. It is ONE quiet line, no box: while the
 * turn runs, what is happening now ("Changing cells in Budget.xlsx · step 7");
 * after it, what was done in a sentence ("Searched the web · 6 sources · read
 * 2 files · changed Budget.xlsx"), built by activityModel.ts. The steps are
 * folded behind that line, grouped by what they were about. A failed look-up
 * the answer did not need is a quiet "tried another way"; only a change that
 * was not made is a warning. Opening a step says in words what was asked and
 * what came back (toolDetailText.ts); the raw input and result are one click
 * further on that step alone, for who builds in Studio, and start closed.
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
    const english = !resolvedLocale || resolvedLocale.toLowerCase().startsWith('en');
    const { entries, results, rows: described, steps, streaming } = messageSteps(msg, { t, sessionSkills, english });
    if (entries.length === 0) return null;

    // What a failure means for the answer (activityModel.settleSteps): made good later, still being worked around,
    // a look-up the answer did not need, or a change that was not made.
    const { statuses, recovered } = settleSteps(steps, streaming);
    const rows = described.map((r, i): Row => {
        const status = statuses[i];
        if (recovered.has(i)) return { ...r, status: 'done', error: null, outcome: t('chat_file_steps.after_retry', 'after a second try') };
        if (status === 'retrying') return { ...r, status, outcome: t('chat_steps.retrying', 'trying another way') };
        if (status === 'detour') return { ...r, status, outcome: t('chat_steps.detour', 'Tried another way') };
        if (status === 'done' && stepKindOf(steps[i]) === 'search' && steps[i].sources.length > 0) return { ...r, status, outcome: resultCount(steps[i].sources.length, t) };
        return { ...r, status };
    });
    const problems = problemsOf(steps, statuses, t);
    const quiet = problems.changes + problems.others === 0 && !problems.noSearch;

    // One finished step that went well is its own line: a summary would only repeat it.
    const bare = !streaming && rows.length === 1 && quiet && statuses[0] !== 'detour';
    return (
        <div className="mt-1.5 mb-2 w-full max-w-3xl text-[length:var(--ui-text-sm)]" data-testid="chat-activity" data-running={streaming ? '' : undefined}>
            {bare
                ? <ActivityRow row={rows[0]} entry={entries[0]} result={results[0]} t={t} />
                : <ActivityList rows={rows} entries={entries} results={results} steps={steps} statuses={statuses} streaming={streaming} problems={problems} t={t} />}
        </div>
    );
}

const resultCount = (count: number, t: TranslateFn): string => (count === 1
    ? t('chat_steps.results_one', '1 result')
    : t('chat_steps.results_other', '{count} results', { count }));

/** A step as the list shows it: described, then weighed by what its failure means (retrying, a detour). */
type Row = Omit<ReturnType<typeof describeChatTool>, 'status'> & { status: StepStatus };

interface ActivityListProps {
    rows: Row[];
    entries: ToolEntry[];
    results: unknown[];
    steps: ActivityStep[];
    statuses: StepStatus[];
    streaming: boolean;
    problems: Problems;
    t: TranslateFn;
}

/**
 * ONE line, and the steps behind it. While the turn runs the line says what is happening now and which step that
 * is; after it, what was done in a sentence. The same button in the same place both times, so nothing moves when
 * the turn ends. The steps are folded until the person opens them, and stay as they left them.
 */
function ActivityList({ rows, entries, results, steps, statuses, streaming, problems, t }: ActivityListProps) {
    const [open, setOpen] = useState(false);
    const HEADER = 'flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 px-2 py-1 text-left text-[var(--ui-text-muted)]';
    return (
        <>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="chat-activity-fold"
                className={`${HEADER} rounded-[var(--ui-radius-md)] hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]`}>
                {streaming
                    ? <LiveLine rows={rows} steps={steps} t={t} />
                    : <SummaryLine steps={steps} statuses={statuses} problems={problems} open={open} t={t} />}
                <ChevronRight size={12} className={`flex-shrink-0 opacity-60 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
            </button>
            {open && (
                <div className="flex flex-col">
                    {groupSteps(steps, statuses, t).map((group) => (group.kind === 'one'
                        ? <ActivityRow key={group.index} row={rows[group.index]} entry={entries[group.index]} result={results[group.index]} t={t} />
                        : <GroupRow key={group.id} title={group.title} indices={group.indices} rows={rows} entries={entries} results={results} t={t} />))}
                </div>
            )}
        </>
    );
}

/** While the turn runs: the step going on now, in the words of its row, and which step of the turn it is. */
function LiveLine({ rows, steps, t }: { rows: Row[]; steps: ActivityStep[]; t: TranslateFn }) {
    const current = currentStep(steps);
    const row = current ? rows[current.index] : null;
    return (
        <>
            <Loader2 size={14} className="flex-shrink-0 animate-spin motion-reduce:animate-none text-[var(--ui-text-muted)]" />
            {/* Keyed by the step, so a new step fades in where the last one stood. */}
            <span key={current ? current.index : 'between'} className="flex min-w-0 items-baseline gap-1.5 animate-fade-in motion-reduce:animate-none" data-testid="chat-activity-current">
                <span className="min-w-0 truncate font-medium">{row ? row.title : t('chat.act.working', 'Working')}</span>
                {row?.detail && <span className="min-w-0 shrink-[3] truncate text-[var(--ui-text-subtle)]" title={row.detail}>{row.detail}</span>}
            </span>
            <span className="whitespace-nowrap text-[var(--ui-text-subtle)]">
                {current
                    ? t('chat_steps.step_n', 'step {n}', { n: current.index + 1 })
                    : rows.length === 1 ? t('chat_steps.count_one', '1 step') : t('chat_steps.count_other', '{count} steps', { count: rows.length })}
            </span>
        </>
    );
}

/** After the turn: what was done, in a sentence; a change that was not made beside it, in the warning colour. */
function SummaryLine({ steps, statuses, problems, open, t }: Pick<ActivityListProps, 'steps' | 'statuses' | 'problems' | 't'> & { open: boolean }) {
    const sources = webSourcesOf(steps, statuses, '').others.length;
    const clauses = summaryClauses(steps, statuses, t, sources);
    const labels = problemLabels(problems, t);
    const sentence = clauses.length > 0 ? clauses.join(' · ') : t('chat_file_steps.title', 'What I did');
    return (
        <>
            <ListChecks size={14} className="flex-shrink-0" />
            <span className="min-w-0 font-medium" data-testid="chat-activity-summary">{sentence}</span>
            {problems.noSearch && (
                <span className="whitespace-nowrap text-[var(--ui-text-subtle)]" data-testid="chat-activity-no-search">{t('chat_steps.problem.no_search', 'Could not search the internet')}</span>
            )}
            {labels.length > 0 && (
                <span className="flex items-center gap-1 whitespace-nowrap text-[var(--warning)]" data-testid="chat-activity-problems">
                    <TriangleAlert size={12} />
                    {labels.join(' · ')}
                </span>
            )}
            {/* Folded, the count alone said nothing: the first problem in plain words beside it. */}
            {labels.length > 0 && !open && problems.lines[0] && (
                <span className="min-w-0 truncate text-[var(--ui-text-subtle)]" data-testid="chat-activity-failed-reason" title={problems.lines[0]}>{problems.lines[0]}</span>
            )}
        </>
    );
}

/** The steps about one thing as one line ("Read Budget.xlsx · 6 times") that opens to them. */
function GroupRow({ title, indices, rows, entries, results, t }: Pick<ActivityListProps, 'rows' | 'entries' | 'results' | 't'> & { title: string; indices: number[] }) {
    const [open, setOpen] = useState(false);
    return (
        <div data-testid="chat-activity-run">
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
                className="flex w-full items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 text-left hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">
                <ToolTile name={entries[indices[0]].name} failed={false} />
                <span className="min-w-0 flex-1 truncate font-medium text-[var(--ui-text)]" title={title}>{title}</span>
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
    if (status === 'interrupted' || status === 'empty' || status === 'steered' || status === 'retrying' || status === 'detour') return <Minus size={12} className="flex-shrink-0 text-[var(--text-tertiary)]" />;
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
    // A look-up the answer did not need: its row is there for who opens the list, in the muted colour.
    const quiet = row.status === 'detour';
    const beside = (failed && row.error) || row.detail;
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
            data-testid="chat-activity-row"
            data-status={row.status}
        >
            <summary className="flex items-center gap-2 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-hover)]">
                <ToolTile name={entry.name} failed={failed} />
                <span className="min-w-0 flex-1 flex items-baseline gap-1.5">
                    <span className={`min-w-0 truncate font-medium ${quiet ? 'text-[var(--ui-text-subtle)]' : 'text-[var(--ui-text)]'}`} title={row.title}>{row.title}</span>
                    {/* A failed step says why on its own line: nobody has to open it to learn that. */}
                    {beside && (
                        <span className="min-w-0 shrink-[3] truncate text-[var(--ui-text-subtle)]" title={beside} data-testid={failed && row.error ? 'chat-activity-row-reason' : undefined}>{beside}</span>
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
