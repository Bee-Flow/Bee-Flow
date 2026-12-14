import { placeAnalysis } from '@shared/appDefinition/analysisOps.mjs';
import { addScreen, updateScreen } from '../state/definitionOps';
import type { AppDefinition, AppScreen } from '../inspector/appDefinition';
import { makeStep, type Preview } from './config';

export function newAnalysisPage(definition: AppDefinition, source: AppScreen, title: string) {
    const { def, screenId } = addScreen(definition, { name: title.slice(0, 80) });
    const roles = source.visibleToRoles;
    const restricted = roles?.length ? updateScreen(def, screenId, { visibleToRoles: [...roles] }) : def;
    return { def: restricted as AppDefinition, screenId };
}

export function insertAnalysis(definition: AppDefinition, screenId: string, request: Preview, labels: { title: string; button: string; budgetLabel?: string; predictionLabels?: string[] }) {
    const panel = placeAnalysis(definition, screenId, makeStep(request), labels);
    return panel && { definition: panel.definition as AppDefinition, nodeId: panel.nodeId };
}
