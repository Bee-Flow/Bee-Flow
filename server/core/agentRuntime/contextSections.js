// @typecheck strict
/**
 * The sections ./contextBuilder assembles into the agent's two system-prompt
 * halves. Each returns the text it adds ('' when it adds nothing); which half
 * a section belongs to is decided by the caller, per the prompt-caching
 * contract documented on buildSystemPrompt.
 *
 * The collaborators in the server's large import cycle are handed in as `d`
 * by ./contextBuilder ({ buildToolHint, memoryStore(), sidePanelWebpageContext(),
 * sidePanelDocumentContext() }), so this module stays out of it.
 */
const houseStyleStore = require('../../stores/houseStyleStore');
const log = require('../../telemetry/log');
const { handoffLabelOf } = require('./handoffLine.mts');

/**
 * @typedef {{ buildToolHint: typeof import('../integrations/integrationTools').buildToolHint, memoryStore: () => typeof import('../../stores/memoryStore'), sidePanelWebpageContext: () => typeof import('../webpages/sidePanelWebpageContext'), sidePanelDocumentContext: () => typeof import('../documents/sidePanelDocumentContext') }} SectionDeps
 */

/**
 * Integration tool hints, so the AI knows what integrations are available (stable).
 * @param {import('./chatStream/turnState').ToolDef[]} tools
 * @param {string} userId
 * @param {SectionDeps} d
 */
async function toolHintSection(tools, userId, d) {
    const mcpCount = tools.filter(t => t.function?.name?.startsWith('mcp_')).length;
    log.info(`[MCP-DEBUG] contextBuilder: building system prompt with ${tools.length} tools (${mcpCount} MCP)`);
    try {
        const toolHint = await d.buildToolHint(tools, userId);
        if (toolHint) {
            log.info(`[MCP-DEBUG] contextBuilder: toolHint added (${toolHint.length} chars)`);
            return toolHint;
        }
        log.info(`[MCP-DEBUG] contextBuilder: toolHint returned empty/null`);
    } catch (e) {
        log.error(`[MCP-DEBUG] contextBuilder: buildToolHint ERROR: ${e.message}`);
    }
    return '';
}

/**
 * Schedule addendum (stable per schedule). An agent driven by a schedule
 * otherwise has no idea the repeat it is being asked about already exists, so
 * it closes runs with advice to go create a recurring automation — every
 * single run, for something the user set up themselves.
 * @param {string} [scheduleText]
 */
function scheduleSection(scheduleText) {
    if (!scheduleText) return '';
    return `\n\n[SCHEDULE]
${scheduleText}
Deliver only the result. Never close with notes about how often this runs, never say you cannot repeat or reschedule yourself, and never suggest creating a recurring automation or reminder — the user already did.`;
}

/**
 * Schedule coverage addendum (R3, volatile: per-run dates, grows between
 * runs). When this turn is being driven by an agent schedule, list the
 * topics the schedule has covered in the past so the model can avoid
 * repeating them unless there's a real update. Only fires when memory is
 * enabled on the agent — opt-in by design.
 * @param {import('./chatStream/turnState').AgentRow} agent
 * @param {string | undefined} scheduleId
 * @param {SectionDeps} d
 */
async function scheduleCoverageSection(agent, scheduleId, d) {
    if (!scheduleId || agent?.config?.memoryEnabled !== true) return '';
    try {
        const memoryStore = d.memoryStore();
        const covered = await memoryStore.getScheduleCoverage(scheduleId, { limit: 30 });
        if (!covered || covered.length === 0) return '';
        const items = covered.map((/** @type {Record<string, any>} */ c) => {
            const when = c.last_confirmed_at ? new Date(c.last_confirmed_at).toISOString().slice(0, 10) : 'previously';
            const label = c.value || c.summary || c.subject;
            return `- ${label} (last covered ${when})`;
        }).join('\n');
        return `\n\n[SCHEDULE COVERAGE — items already surfaced in past runs of this schedule]
${items}

Skip these unless there is a material update since the date shown. If you do include one, lead with what changed.`;
    } catch (err) {
        log.warn(`[contextBuilder] schedule coverage lookup failed: ${err.message}`);
        return '';
    }
}

/**
 * House style awareness (stable). Org-level Word/DOCX template that gets
 * applied to every .docx Bee Flow builds (create_word_document, the
 * Notebook's Word export). We tell the model the style is active so it can
 * match tone/structure; the model should NOT try to set fonts or colors in
 * Markdown.
 * @param {string | null} [orgId]
 */
async function houseStyleSection(orgId) {
    if (!orgId) return '';
    try {
        const houseStyle = await houseStyleStore.getDefaultForOrg(orgId);
        if (!houseStyle) return '';
        const tone = houseStyle.styleMeta?.toneDescription;
        return `\n\n[HOUSE STYLE ACTIVE]
Org Word/DOCX kantoorstijl "${houseStyle.name}" wordt automatisch toegepast op elk .docx: create_word_document en de Word-export van het Notebook${houseStyle.description ? ` — ${houseStyle.description}` : ''}.${tone ? ` Tone of voice: ${tone}.` : ''} Schrijf de inhoud in Markdown — opmaak (lettertype, koppen, marges, header/footer) komt uit de kantoorstijl; geen inline styling nodig.`;
    } catch (e) {
        log.warn('[contextBuilder] house style lookup failed:', e.message);
        return '';
    }
}

const NOTEBOOK_CAPABILITY = `\n\n[NOTEBOOK CAPABILITY]
A Notebook panel is available in the user's UI. When you write Dutch, call it "notitieboek" (never "notitieblok" or "notebook"). Tools:
- notebook_read: Read content. Modes: "outline" (default—headings+stats), "section" (one section by heading), "search" (find text), "full" (entire doc). Use outline first, then section/search for targeted access.
- notebook_write: Replace ALL content (for new documents or full rewrites). Write in Markdown.
- notebook_replace: Replace a SPECIFIC portion (find_text + replace_text). Preferred for partial edits.
- notebook_insert: Add content at "start", "end", or "after" a heading.

CRITICAL — WHEN TO WRITE TO THE NOTEBOOK:
- Only call notebook_write, notebook_replace, or notebook_insert when the user has EXPLICITLY asked you to put something in the notebook (e.g. "save this to the notebook", "schrijf dit in het notebook", "zet in mijn notitie", "add to the document", "write the report in the notebook", "noteer dit", "draft a letter in the notebook").
- Mere requests to "write", "draft", "summarise", "translate", "rewrite", "explain", or produce long-form content are NOT a notebook request — reply in chat instead. The user will explicitly ask if they want it in the notebook.
- If unsure whether the user wants the output in the notebook, do NOT write to it. Reply in chat and ask, or just answer in chat.
- The notebook is the user's document — never overwrite, append to, or modify it without an explicit instruction to do so.

When you DO use a notebook tool (after an explicit request), do NOT also write the document text in your chat reply. Acknowledge briefly (one short sentence) and stop — the user reads the result in the Notebook panel. Use Markdown inside the notebook for headings, bold, tables, lists, code blocks.`;

const NOTEBOOK_OPEN = `\n\n[NOTEBOOK OPEN]
The Notebook panel is currently open. Edit rules: 1) Before notebook_replace, use notebook_read mode="search" or mode="section" to get exact text. 2) Copy find_text EXACTLY from read output. 3) For partial edits always prefer notebook_replace over notebook_write. 4) After any notebook tool call, your chat reply is at most one short confirmation sentence — do not repeat the new or modified content.`;

/**
 * Notebook context. Two flags from the client:
 *   - notebookspaceAvailable: the Notebook panel exists (may be closed).
 *     Tells the model that calling notebook_write will auto-open it.
 *   - notebookspaceContent: the panel is currently open. `undefined` =
 *     closed; `""` = "open but blank".
 * The rules are static (stable); the selection changes as the user clicks
 * around (volatile).
 *
 * The flags follow the USER's gates; the agent may still lack the notebook
 * tools (a curated agent without the workspace app, external tools off). Then
 * nothing is said: the blocks name tools the model could not call. The tool
 * set is fixed for the conversation, so the stable half stays the same.
 * @param {import('./chatStream/turnState').MessageMetadata} messageMetadata
 * @param {ReadonlyArray<{ function?: { name?: string } }>} tools the turn's tool stack
 */
function notebookSections(messageMetadata, tools) {
    let stable = '';
    let volatile = '';
    const hasNotebook = tools.some(t => t.function?.name === 'notebook_write' || t.function?.name === 'notebook_read');
    if (!hasNotebook) return { stable, volatile };
    if (messageMetadata?.notebookspaceAvailable) stable += NOTEBOOK_CAPABILITY;
    if (messageMetadata?.notebookspaceContent !== undefined) {
        stable += NOTEBOOK_OPEN;
        if (messageMetadata.notebookspaceSelection && messageMetadata.notebookspaceSelection.trim()) {
            volatile += `\n\n[SELECTED TEXT IN NOTEBOOK]\nThe user selected this text:\n\`\`\`\n${messageMetadata.notebookspaceSelection}\n\`\`\`\nUse notebook_replace with find_text set to EXACTLY this text. Set replace_text to the new version.`;
        }
    }
    return { stable, volatile };
}

/**
 * The side panel's live content (volatile): an open webpage — so the AI can
 * reason about "this page" / "deze pagina" without a tool call — and an open
 * document. Agents have no document tools, so the open document's text goes
 * in read-only, and only on a turn whose request carries it.
 * @param {import('./chatStream/turnState').MessageMetadata} messageMetadata
 * @param {string} userId
 * @param {SectionDeps} d
 */
async function sidePanelSections(messageMetadata, userId, d) {
    let volatile = '';
    if (messageMetadata?.sidePanelWebpage?.id) {
        try {
            const { buildSidePanelWebpageContext } = d.sidePanelWebpageContext();
            const block = await buildSidePanelWebpageContext(messageMetadata.sidePanelWebpage, userId);
            if (block) volatile += block;
        } catch (e) {
            log.warn('[contextBuilder] sidePanelWebpage injection failed:', e.message);
        }
    }
    if (messageMetadata?.sidePanelDocument) {
        try {
            const { buildAgentContent } = d.sidePanelDocumentContext();
            const block = await buildAgentContent(messageMetadata.sidePanelDocument, userId);
            if (block) volatile += block;
        } catch (e) {
            log.warn('[contextBuilder] sidePanelDocument injection failed:', e.message);
        }
    }
    return volatile;
}

/**
 * A persona with a hand-off renders "hand it over with the <action>" into the
 * stored prompt, but some runs withhold that action (a public embed visitor, an
 * unattended run that drops actions needing confirmation). Then the model is
 * told so, instead of promising a hand-off that never happens. Stable: the tool
 * set is fixed for the conversation.
 * @param {string | null | undefined} systemPrompt the agent's stored prompt
 * @param {ReadonlyArray<{ function?: { name?: string } }>} tools the turn's final tool stack
 */
function handoffUnavailableSection(systemPrompt, tools) {
    const label = handoffLabelOf(systemPrompt);
    if (!label || tools.some(t => t.function?.name === label)) return '';
    return `\n\n[HAND-OFF UNAVAILABLE]\nIn this conversation the "${label}" hand-off action is not available. When you cannot answer a question, say plainly that you cannot answer it here and, if you can, how to reach a person. Do not say that you have handed the question over.`;
}

/**
 * Strict knowledge mode: a hard constraint prepended at the TOP of the system
 * prompt. It depends on the tool stack: an agent with the kb_search tool never
 * gets the auto-injected "KNOWLEDGE BASE RESULTS" section (contextEnrichment
 * skips that search and leaves it to the tool), so its rule is to search first,
 * not to refuse when the section is missing.
 * @param {{ hasKbSearch: boolean }} opts
 */
function strictKnowledgePreamble({ hasKbSearch }) {
    const sources = hasKbSearch
        ? 'what the kb_search tool returns, any "PROJECT KNOWLEDGE BASE" passages, and files the user attached'
        : 'the "KNOWLEDGE BASE RESULTS" section below, any "PROJECT KNOWLEDGE BASE" passages, and files the user attached';
    const search = hasKbSearch
        ? 'Before you answer a question on a real topic, search your knowledge base with kb_search. Never refuse before you have searched.'
        : 'When there is no "KNOWLEDGE BASE RESULTS" section, or it does not contain the answer, the answer is not in your material.';
    return `⚠️ CRITICAL OPERATIONAL CONSTRAINT — READ FIRST ⚠️
You are operating in STRICT KNOWLEDGE MODE. This constraint takes precedence over the instructions below.

RULES:
1. Answer questions only from the material you have been given in this conversation: ${sources}.
2. ${search}
3. If the answer is not in that material, say so plainly, for example: "I don't have information about that in my knowledge base." Suggest the user rephrase or ask about a topic the knowledge base covers.
4. NEVER fill gaps from your training data or general knowledge, and never guess or infer beyond what the sources state.
5. It is BETTER to say you do not know than to give a wrong or made-up answer.
6. Greetings and small talk need no source; reply to them briefly.

`;
}

module.exports = {
    toolHintSection, scheduleSection, scheduleCoverageSection, houseStyleSection,
    notebookSections, sidePanelSections, strictKnowledgePreamble, handoffUnavailableSection,
};
