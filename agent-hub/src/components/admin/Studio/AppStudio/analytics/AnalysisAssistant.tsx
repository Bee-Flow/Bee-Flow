import { Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useEditorChrome } from '../editor/EditorChromeContext';
import useAskAi from '../inspector/useAskAi';
import { taskOf, type Analysis, type Preview } from './config';

type T = ReturnType<typeof useTranslation>['t'];

// Only schema keys and calculation settings belong in the editable request. Never send
// preview data, filter values, the starting address, a budget or scenario inputs.
function mapping(t: T, a: Analysis) {
    const value = a.kind === 'predict' ? 'target' : a.kind === 'optimize' ? 'benefit' : 'value';
    const item = a.kind === 'optimize' ? { assignment: 'task', budget: 'item', route: 'stop' }[a.mode] : 'label';
    const keys: Record<string, string> = {
        dateField: 'date', valueField: value, labelField: item, groupField: 'group', costField: 'cost',
        resourceField: 'resource', latitudeField: 'latitude', longitudeField: 'longitude',
        features: 'features', horizon: 'horizon', threshold: 'threshold',
    };
    const settings = Object.entries(a)
        .filter(([k, v]) => Object.hasOwn(keys, k) && v != null && v !== '' && (!Array.isArray(v) || v.length))
        .map(([k, v]) => t('studio_analysis.' + keys[k]) + ' – ' + (Array.isArray(v) ? v.join(', ') : String(v)));
    if (a.kind === 'forecast') {
        const choices = [a.interval, a.aggregation, a.method, a.gaps].filter(Boolean).map((v) => t('studio_analysis.' + v));
        settings.push(...choices);
    }
    return settings.join(' · ');
}

export function analysisDraft(t: T, table: string, { analysis, where }: Preview): string {
    const task = taskOf(analysis);
    const settings = mapping(t, analysis);
    return [
        t('studio_analysis.ask_setup_text', { table, task: t('studio_analysis.' + task) }),
        settings && t('studio_analysis.ask_mapping', { settings }),
        where?.field && t('studio_analysis.ask_filter', { field: where.field }),
        task === 'budget' && t('studio_analysis.ask_budget'),
        task === 'route' && t('studio_analysis.ask_start'),
        analysis.kind === 'predict' && analysis.scenario && t('studio_analysis.ask_scenario'),
    ].filter(Boolean).join('\n');
}

export default function AnalysisAssistant({ request, table }: { request?: Preview; table?: string }) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const ask = useAskAi();
    if (!chrome?.askAi || chrome.hasAssistant === false) return null;
    const prepare = () => ask(request && table ? analysisDraft(t, table, request) : t('studio_analysis.ask_source'));
    return <button type="button" className="sa-assistant" title={t('studio_analysis.ask_setup_hint')} onClick={prepare}>
        <Sparkles size={16} aria-hidden />{t('studio_analysis.ask_setup')}
    </button>;
}
