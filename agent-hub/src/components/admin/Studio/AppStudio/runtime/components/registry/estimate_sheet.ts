import { Calculator } from 'lucide-react';
import type { ComponentExtension } from '../../componentRegistry.types';
import AppEstimateSheet from '../AppEstimateSheet';

const entry: ComponentExtension = {
    Component: AppEstimateSheet,
    icon: Calculator,
    sample: {
        props: {
            source: { kind: 'static', value: [{ id: 'a', title: 'Frame', group: 'Assembly', quantity: 3, unitCost: 24.5 }] },
        },
    },
};

export default entry;
