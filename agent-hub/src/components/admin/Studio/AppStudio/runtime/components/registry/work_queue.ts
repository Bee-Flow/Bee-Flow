import { ListChecks } from 'lucide-react';
import type { ComponentExtension } from '../../componentRegistry.types';
import AppWorkQueue from '../AppWorkQueue';

const entry: ComponentExtension = {
    Component: AppWorkQueue,
    icon: ListChecks,
    sample: {
        props: {
            source: { kind: 'static', value: [{ id: 'a', title: 'Check the plan', status: 'Review', assignee: 'Robin' }] },
        },
    },
};

export default entry;
