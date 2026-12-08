/**
 * surfaceGuidance.mts: when an answer is a card, a form or plain text. One block for both chats.
 *
 * The tools that show something (ask_user, show_ui, the show_* widgets) each say what they draw; this block leaves
 * the choice to the model: a card, unasked, whenever it makes the answer easier to take in, with an example of what
 * fits each offered tool. It is not a decision order that ends in "else text": a model that reads one stays with
 * text for everything it is not sure of. What protects the user stays a rule: data that was given, sources kept,
 * ask_user only for what blocks. Both prompt builders append it after the reply-language rule:
 * routes/ai/directChat/promptAssembly.js and core/agentRuntime/contextBuilder.js. It rides there, and not in the
 * default direct-chat prompt, because an organisation's own prompt and an agent's own prompt replace that default
 * while the tools are still offered.
 *
 * The text depends on the NAMES of the offered tools only, so it is byte-identical for every turn of a conversation
 * on the same client and sits in the cached prefix. No tool, no block.
 *
 * One line is for direct chat alone (`cardEndsTurn`): there a round that only showed cards under the answer's text
 * ends the turn (usecases/ai/directChat/cardTurnEnd.mts), so the model reads that the text comes first and the card
 * last. Agent chat runs a model round after every card and gets the block without that line.
 *
 * This module imports nothing: it is read by the prompt builders, which sit low in the import graph.
 */

const ASK_USER = 'ask_user';
const SHOW_CHART = 'show_chart';
const SHOW_LIST = 'show_list';
const WIDGET_PREFIX = 'show_';

/** What fits which tool, in the order the block names them; show_ui last, for what no widget fits. */
const FITS: ReadonlyArray<readonly [tool: string, what: string]> = [
    ['show_list', 'news headlines and search results, each with its source'],
    ['show_forecast', 'the weather'],
    ['show_record', 'one person, company, product or place'],
    ['show_stats', 'key figures'],
    ['show_chart', 'a trend or parts of a whole'],
    ['show_table', 'rows with the same fields'],
    ['show_comparison', 'options to choose from'],
    ['show_timeline', 'a schedule or dated events'],
    ['show_gallery', 'pictures'],
    ['show_calculator', 'costs, a loan or a conversion to try with other figures'],
    ['show_ui', 'anything else with structure'],
];

const ASK_RULE = (nextStep: string): string => [
    'You cannot go on without the user\'s answer (a choice, a date, a number, yes or no): ask_user, once, with everything you need.',
    'Confirm an action that sends, pays, books or deletes the same way, with labels that say what happens.',
    'What you can reasonably assume, you assume and say so.',
    `An optional next step is ${nextStep}, never ask_user.`,
].join(' ');

const FREEDOM_RULE = (names: ReadonlySet<string>): string => [
    'Use your own judgement, unasked: show a card instead of text whenever it makes the answer easier to scan, compare, act on or look at, however short the question.',
    `What fits: ${FITS.filter(([tool]) => names.has(tool)).map(([tool, what]) => `${what} (${tool})`).join(', ')}.`,
    'Around a card, the text is a real overview in your own words (what stands out, how it connects, what it means for the user), not a one-line conclusion, and does not repeat what the card shows.',
    'News and research give substance: per item its key facts (who, what, figures, why it matters) in two to four sentences, in the item\'s detail or the text, only from the sources.',
    'In doubt between a card and a text list of headlines, results or products: the card.',
].join(' ');

const TURN_END_RULE = 'A card ends your turn: finish every other step first (searches, pages, files), write the whole text of the answer, then call the card tool or tools in the same message. They are shown under the text and nothing can follow them.';

const TEXT_RULE = 'Text is for prose: explanations, steps, arguments, advice, the summary of a text, drafts, letters, code, one fact (a date, a yes or no, one number), what the user will copy. A small table inside a longer text stays markdown.';

const CARD_RULES = 'A card shows only data from a tool result, a file or the user\'s message, never figures from memory. Copy figures, prices and dates exactly from the source, never rounded or recomputed; when sources differ, show the one you cite and say so in the text. Do not repeat a card in text; sources go in the card (an item\'s url, the card\'s sources), the rest as text links. Never write the JSON or Express of an interface in your answer: when a show_* call fails, fix it once, else answer in text.';

const CHART_RULE = 'Charts: a series of figures from the sources (prices over time, a ranking with values) is a show_chart, unasked. show_chart for bar, line, area, pie and donut; a vega-lite block only for other chart types; mermaid for structure and flow, not for numbers.';

const PLACES_RULE = 'Places (restaurants, hotels, shops, sights): show_list, per place its picture if a tool gave one, what it is known for, address or area, and the source link; at least five when the sources have them.';

const CLOSING = 'When the user names the form (a chart, a table, "in words", "a list I can copy"), follow that. A file they ask for (Excel, Word, PDF, slides) is a file, not a card. Your own instructions about how to present answers come first.';

function cardBlock(names: ReadonlySet<string>, cardEndsTurn = false): string {
    return [
        '\n\n## Cards, charts and forms',
        FREEDOM_RULE(names),
        ...(cardEndsTurn ? [TURN_END_RULE] : []),
        TEXT_RULE,
        ...(names.has(ASK_USER) ? [ASK_RULE('a button on a card or one plain sentence')] : []),
        CARD_RULES,
        ...(names.has(SHOW_CHART) ? [CHART_RULE] : []),
        ...(names.has(SHOW_LIST) ? [PLACES_RULE] : []),
        CLOSING,
    ].join('\n');
}

const ALL_TOOLS: ReadonlySet<string> = new Set([ASK_USER, ...FITS.map(([tool]) => tool)]);

/** The block when ask_user, show_ui and the widgets are all offered: what a web client gets. */
export const SURFACE_GUIDANCE: string = cardBlock(ALL_TOOLS);

/** The block when only ask_user is offered (a client that draws forms but no surfaces). */
export const ASK_ONLY_GUIDANCE: string = `\n\n## Asking the user\n${ASK_RULE('one plain sentence')}`;

type ToolLike = { function?: { name?: unknown } | null } | null | undefined;

/**
 * The guidance for a turn's tools: the card rules when a surface tool is offered, the asking rule alone when only
 * ask_user is, an empty string otherwise. Starts with a blank line, like the other prompt addenda.
 * `cardEndsTurn`: the chat ends a turn on a round that only showed cards (direct chat), and the card rules say so.
 */
export function surfaceGuidanceFor(tools: readonly ToolLike[] | null | undefined, { cardEndsTurn = false }: { cardEndsTurn?: boolean } = {}): string {
    const names = new Set<string>();
    for (const tool of tools ?? []) {
        const name = tool?.function?.name;
        if (typeof name === 'string') names.add(name);
    }
    const ask = names.has(ASK_USER);
    const surfaces = [...names].some((name) => name.startsWith(WIDGET_PREFIX));
    if (!surfaces) return ask ? ASK_ONLY_GUIDANCE : '';
    return cardBlock(names, cardEndsTurn);
}
