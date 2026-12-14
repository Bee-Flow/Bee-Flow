import { CalendarRange } from 'lucide-react';
import type { ComponentExtension } from '../../componentRegistry.types';
import AppResourcePlanner from '../AppResourcePlanner';

const entry: ComponentExtension = {
    Component: AppResourcePlanner,
    icon: CalendarRange,
    sample: {
        props: {
            startDate: '2026-03-16',
            resources: { kind: 'static', value: [{ id: 'm', name: 'Morgan' }] },
            source: { kind: 'static', value: [{ id: 'a', title: 'Installation', date: '2026-03-16', resourceId: 'm', hours: 3 }] },
        },
    },
};

export default entry;
