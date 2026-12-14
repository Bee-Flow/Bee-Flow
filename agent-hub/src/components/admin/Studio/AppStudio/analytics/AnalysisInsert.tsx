import { useState } from 'react';
import { PanelTopOpen } from 'lucide-react';
import { analysisPages } from '@shared/appDefinition/analysisOps.mjs';
import useTranslation from '@/hooks/useTranslation';
import type { AnalysisViewProps } from './AnalysisView';
import type { TableColumn } from '../inspector/aiFieldMatching';
import { taskOf, type Preview } from './config';
import { insertAnalysis, newAnalysisPage } from './insertAnalysis';

interface InsertProps { request: Preview; title: string; view: AnalysisViewProps; fields: TableColumn[] }

function inputOptions(a: Preview['analysis'], fields: TableColumn[], editable: boolean) {
    const budget = editable && taskOf(a) === 'budget';
    const predictionLabels = editable ? predictionFields(a, fields) : undefined;
    const hint = budget ? 'budget_input_hint' : predictionLabels ? 'prediction_input_hint' : 'settings_only';
    return { budget, predictionLabels, hint };
}

function predictionFields(a: Preview['analysis'], fields: TableColumn[]) {
    if (a.kind !== 'predict') return undefined;
    return a.features.map((key) => fields.find((f) => f.key === key)?.name || key);
}

export default function AnalysisInsert({ request, title, view, fields }: InsertProps) {
    const { t } = useTranslation();
    const [failed, setFailed] = useState(false);
    const [choice, setChoice] = useState<string>();
    const [editable, setEditable] = useState(request.analysis.kind === 'predict' && !!request.analysis.scenario);
    const { definition, screenId } = view;
    const screen = definition?.screens?.find((s) => s.id === screenId);
    if (!screen || !definition) return <p>{t('studio_analysis.select_screen')}</p>;
    const pages = analysisPages(definition);
    const currentAllowed = pages.some((p) => p.id === screenId);
    const selected = choice ?? (currentAllowed ? screen.id : '');
    const task = taskOf(request.analysis);
    const { budget, predictionLabels, hint } = inputOptions(request.analysis, fields, editable);
    const insert = () => {
        if (view.disabled) return;
        const dest = selected ? { def: definition, screenId: selected } : newAnalysisPage(definition, screen, title);
        const button = t('studio_analysis.run_' + task);
        const budgetLabel = budget ? t('studio_analysis.capacity') : undefined;
        const added = insertAnalysis(dest.def, dest.screenId, request, { title, button, budgetLabel, predictionLabels });
        if (!added) setFailed(true);
        else view.onInsert(added.definition, added.nodeId, dest.screenId);
    };
    return <div className="sa-insert">
        <div>
            <label className="sa-destination">{t('studio_analysis.target_page')}
                <select disabled={view.disabled} value={selected} onChange={(e) => { setChoice(e.target.value); setFailed(false); }}>
                    {pages.map((page) => <option key={page.id} value={page.id}>{page.name || page.id}</option>)}
                    <option value="">{t('studio_analysis.new_page')}</option>
                </select>
            </label>
            {(task === 'budget' || task === 'predict') && <label className="sa-budget">
                <input type="checkbox" checked={editable} disabled={view.disabled} onChange={(e) => setEditable(e.target.checked)} />
                {t(task === 'budget' ? 'studio_analysis.budget_input' : 'studio_analysis.prediction_input')}
            </label>}
            {!currentAllowed && <p>{t('studio_analysis.new_page_hint')}</p>}
            <p>{t('studio_analysis.' + hint)}</p>
            {failed && <p role="alert">{t('studio_analysis.insert_failed')}</p>}
        </div>
        <button type="button" className="sa-primary" onClick={insert} disabled={view.disabled}>
            <PanelTopOpen size={16} aria-hidden />{t('studio_analysis.add')}
        </button>
    </div>;
}
