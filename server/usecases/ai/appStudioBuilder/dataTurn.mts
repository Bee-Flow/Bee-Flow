/**
 * A turn of the App Studio assistant in the Data area: a small, view-scoped tool pack and a compact
 * front instead of the whole builder menu and its instructions.
 *
 *   front (cached)   the data rules for the pack, the digest of the data model, the pack's tools
 *   per turn         the IN VIEW note (the focus packet), the language note, the work mode, the
 *                    confirmation of a held change, a short history
 *
 * Outside the Data area (no `dataView` in the editor context, or its Variables tab) this answers
 * null and the turn is the builder's as before. See appStudio/dataPack/ for the parts.
 */

import { createRequire } from 'node:module';

import { dataPackMenu, dataPackToolNames, dataViewOf, type DataView } from '../../../appStudio/dataPack/dataPackView.mts';
import { renderDataDigest } from '../../../appStudio/dataPack/dataDigest.mts';
import { dataSystemPrompt } from '../../../appStudio/dataPack/dataPackPrompt.mts';
import { renderFocusPacket } from '../../../appStudio/dataPack/focusPacket.mts';
import { focusProfile } from '../../../appStudio/dataPack/focusProfile.mts';
import { DATA_HISTORY_TOKENS } from '../../../appStudio/dataPack/dataTurnBudget.mts';
import { recipeToolMenu } from '../../../appStudio/warehouse/recipeMenu.mts';
import { builderTurnMenu } from '../../../appStudio/builderTools/builderTurnRights.mts';
import { ASK_QUESTIONS_TOOL, type WorkMode } from './workMode.mts';

const nodeRequire = createRequire(import.meta.url);
const { TOOL_SCHEMAS } = nodeRequire('../../../appStudio/builderTools') as { TOOL_SCHEMAS: readonly MenuTool[] };
const { EDITOR_CONTEXT_PREFIX, WORK_MODE_PREFIX } = nodeRequire('./turnLoop') as { EDITOR_CONTEXT_PREFIX: string; WORK_MODE_PREFIX: string };

type Obj = Record<string, unknown>;
type MenuTool = { type?: string; function: { name: string; description?: string; parameters?: object } };

export type DataTurn = {
    view: DataView;
    sys: string;
    tools: MenuTool[];
    /** The IN VIEW note, with its machine-note prefix. */
    focusNote: string;
    /** The work mode as a data turn reads it, or null without a work mode. */
    workModeNote: string | null;
};

/** In the Data area no plan card is drawn: the work mode becomes this, except discuss, which keeps its own rule. */
const DATA_WORK_MODE = 'DATA. No plan card here: work in small proposals the user applies. When something essential is unclear, ask ALL questions in ONE app_ask_questions call; otherwise go ahead.';

/** The profile overrides for composing a data turn: no few-shots of screen building, and a short history. */
export function dataComposeProfile<P extends { historyBudgetTokens?: number; fewShots?: number }>(profile: P): P {
    const own = typeof profile.historyBudgetTokens === 'number' ? profile.historyBudgetTokens : DATA_HISTORY_TOKENS;
    return { ...profile, fewShots: 0, historyBudgetTokens: Math.min(own, DATA_HISTORY_TOKENS) };
}

type Input = {
    editorContext: Obj | null | undefined;
    draftWrap: Obj & { userId: string; dataModel?: unknown; rowCounts?: unknown };
    message: unknown;
    recipeOn: boolean;
    builderTurn: boolean;
    workMode?: WorkMode | null;
    /** The discuss rule as the builder words it (turnNotes.renderWorkModeNote); only read for discuss. */
    discussNote?: string | null;
};

/** The tool menu of a data turn: the pack, without the recipe tools when they are off, with the question card in a work mode. */
function dataMenu(view: DataView, i: Input): MenuTool[] {
    const pack = recipeToolMenu(dataPackMenu(TOOL_SCHEMAS, dataPackToolNames(view, i.message)), i.recipeOn);
    const withAsk = [...pack, ...(i.workMode ? [ASK_QUESTIONS_TOOL as MenuTool] : [])];
    return i.builderTurn ? builderTurnMenu(withAsk) : withAsk;
}

/** The data turn for this request, or null when the person is not in the Data area. */
export async function prepareDataTurn(i: Input): Promise<DataTurn | null> {
    const view = dataViewOf(i.editorContext);
    if (!view) return null;
    const tools = dataMenu(view, i);
    const names = new Set(tools.map((t) => t.function.name));
    const sys = dataSystemPrompt(names, renderDataDigest(i.draftWrap));
    const ctx = i.editorContext ?? null;
    const profile = view === 'table'
        ? await focusProfile(i.draftWrap as never, { tableId: ctx?.tableId, stepIndex: ctx?.stepIndex, recipeOn: i.recipeOn })
        : null;
    const focus = renderFocusPacket({ view, context: ctx, dataModel: i.draftWrap.dataModel, profile });
    const workModeNote = !i.workMode ? null : i.workMode === 'discuss' ? (i.discussNote ?? null) : `${WORK_MODE_PREFIX}\n${DATA_WORK_MODE}`;
    return { view, sys, tools, focusNote: `${EDITOR_CONTEXT_PREFIX}\n${focus}`, workModeNote };
}
