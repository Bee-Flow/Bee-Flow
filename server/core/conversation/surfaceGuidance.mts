/**
 * surfaceGuidance.mts: when an answer is a card, a form or plain text. One block for both chats.
 *
 * The tools that show something (ask_user, show_ui, the show_* widgets) each say what they draw; this block says
 * which of them an answer needs, if any, and in which order to decide. Both prompt builders append it after the
 * reply-language rule: routes/ai/directChat/promptAssembly.js and core/agentRuntime/contextBuilder.js. It rides
 * there, and not in the default direct-chat prompt, because an organisation's own prompt and an agent's own prompt
 * replace that default while the tools are still offered.
 *
 * The text depends on the NAMES of the offered tools only, so it is byte-identical for every turn of a conversation
 * on the same client and sits in the cached prefix. No tool, no block.
 *
 * This module imports nothing: it is read by the prompt builders, which sit low in the import graph.
 */

const ASK_USER = 'ask_user';
const SHOW_UI = 'show_ui';
const SHOW_CHART = 'show_chart';
const WIDGET_PREFIX = 'show_';

const ASK_RULE = (nextStep: string): string => [
    'You cannot go on without the user\'s answer (a choice, a date, a number, yes or no, a few details): ask_user, once, with everything you need.',
    'Confirm an action that sends, pays, books or deletes the same way, with labels that say what happens.',
    'What you can reasonably assume, you assume and say so.',
    `An optional next step is ${nextStep}, never ask_user.`,
].join(' ');

const DATA_RULE = (showUi: boolean): string => [
    'The answer is data the user will scan, compare or act on (four or more rows with the same fields, two to four options to choose from, numbers over time or parts of a whole, a few key figures, one person, company, product or place with several facts, a schedule, pictures, a weather forecast):',
    `the show_* tool that fits, ${showUi ? 'show_ui only when none fits, ' : ''}plus one or two sentences with the conclusion.`,
    'This holds however short or quick the question.',
].join(' ');

const TEXT_RULE = 'Everything else is text: explanations, advice, summaries, drafts, letters, code, one fact no card is made for (a date, a yes or no, one number), anything the user will copy. A small table that supports a longer text stays a markdown table.';

const CARD_RULES = 'A card shows only data from a tool result, a file or the user\'s message, never figures from memory. Do not repeat a card in text; sources go in the card, and those that do not fit stay as links in the text. Never write the JSON or Express of an interface in your answer: when a show_* call fails, fix it once, else answer in text.';

const CHART_RULE = 'Charts: show_chart for bar, line, area, pie and donut; a vega-lite block only for other chart types; mermaid for structure and flow, not for numbers.';

const CLOSING = 'When the user names the form (a chart, a table, "in words", "a list I can copy"), follow that. A file they ask for (Excel, Word, PDF, slides) is a file, not a card. Your own instructions about how to present answers come first.';

function cardBlock(offered: { ask: boolean, showUi: boolean, chart: boolean }): string {
    const rules = [
        ...(offered.ask ? [ASK_RULE('a button on a card or one plain sentence')] : []),
        DATA_RULE(offered.showUi),
        TEXT_RULE,
    ];
    return [
        '\n\n## Cards, charts and forms',
        'You can show a result instead of writing it. Decide per answer, in this order:',
        ...rules.map((rule, i) => `${i + 1}. ${rule}`),
        CARD_RULES,
        ...(offered.chart ? [CHART_RULE] : []),
        CLOSING,
    ].join('\n');
}

/** The block when ask_user, show_ui and the widgets are all offered: what a web client gets. */
export const SURFACE_GUIDANCE: string = cardBlock({ ask: true, showUi: true, chart: true });

/** The block when only ask_user is offered (a client that draws forms but no surfaces). */
export const ASK_ONLY_GUIDANCE: string = `\n\n## Asking the user\n${ASK_RULE('one plain sentence')}`;

type ToolLike = { function?: { name?: unknown } | null } | null | undefined;

/**
 * The guidance for a turn's tools: the card rules when a surface tool is offered, the asking rule alone when only
 * ask_user is, an empty string otherwise. Starts with a blank line, like the other prompt addenda.
 */
export function surfaceGuidanceFor(tools: readonly ToolLike[] | null | undefined): string {
    const names = new Set<string>();
    for (const tool of tools ?? []) {
        const name = tool?.function?.name;
        if (typeof name === 'string') names.add(name);
    }
    const ask = names.has(ASK_USER);
    const surfaces = [...names].some((name) => name.startsWith(WIDGET_PREFIX));
    if (!surfaces) return ask ? ASK_ONLY_GUIDANCE : '';
    return cardBlock({ ask, showUi: names.has(SHOW_UI), chart: names.has(SHOW_CHART) });
}
