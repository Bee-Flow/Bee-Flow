import type { StepKindModule } from './stepKinds';
import { defaultsFor, makeStep, type Kind } from '../analytics/config';

export function analysisStep(kind: Kind, icon: StepKindModule['meta']['icon'], label: string, blurb: string, phrase: string): StepKindModule {
    return {
        kind,
        meta: {
            group: 'Data', server: true, icon, label, blurb,
            labelKey: 'studio_analysis.' + kind, blurbKey: 'studio_analysis.' + kind + '_help',
        },
        newStep: () => makeStep({ tableId: '', analysis: defaultsFor(kind === 'optimize' ? 'budget' : kind, []) }, kind + '_result'),
        phrase: { texts: { [kind]: phrase } },
        fields: {
            source: { label: ['studio_analysis.rows', 'Rows'], hint: ['studio_analysis.input_help', 'Choose a table or provide an array of rows with a formula.'] },
            scenario: { label: ['studio_analysis.scenario', 'New inputs'], hint: ['studio_analysis.scenario_help', 'Provide an object with a number for every input column.'] },
            capacity: { label: ['studio_analysis.capacity', 'Available budget'] },
            resultVar: { hint: ['studio_analysis.result_hint', 'Bind Analysis results to vars.<name> or use the result in another step.'] },
        },
    };
}
