import { ChartSpline } from 'lucide-react';
import type { ComponentExtension } from '../../componentRegistry.types';
import AppAnalysisResult from '../AppAnalysisResult';

const entry: ComponentExtension = {
    Component: AppAnalysisResult,
    icon: ChartSpline,
    sample: { props: { value: { kind: 'static', value: {
        kind: 'optimize', mode: 'budget', inputCount: 3, capacity: 100, spent: 85, remaining: 15, totalValue: 160,
        rows: [{ label: 'A', cost: 50, value: 100 }, { label: 'C', cost: 35, value: 60 }],
    } } } },
};

export default entry;
