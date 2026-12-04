import { CalendarRange, KanbanSquare, List, type LucideIcon } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { SegmentedControl } from './SegmentedControl';

/**
 * ViewSwitch: List · Board · Planning, the one way to switch how tasks are shown (member round 2026-12-04: My tasks
 * had three bare icons with the list first, a project's Tasks tab words with the board first). Always the words with
 * their glyphs, always in this order; a page may add its own views after them (the hierarchy under advanced planning).
 */
export type TaskView = 'list' | 'board' | 'planning';
export const TASK_VIEWS: readonly TaskView[] = ['list', 'board', 'planning'];

interface ExtraView<T extends string> {
    id: T;
    label: string;
    icon: LucideIcon;
}

interface ViewSwitchProps<T extends string> {
    value: TaskView | T;
    onChange: (view: TaskView | T) => void;
    /** Views of this page only, after the three. */
    extra?: readonly ExtraView<T>[];
    className?: string;
}

export function ViewSwitch<T extends string = never>({ value, onChange, extra = [], className }: ViewSwitchProps<T>) {
    const { t } = useTranslation();
    const options = [
        { id: 'list' as const, label: t('project_tasks.view_list', 'List'), icon: List },
        { id: 'board' as const, label: t('project_tasks.view_board', 'Board'), icon: KanbanSquare },
        { id: 'planning' as const, label: t('project_tasks.planning', 'Planning'), icon: CalendarRange },
        ...extra,
    ];
    return <SegmentedControl<TaskView | T> label={t('project_tasks.view', 'View')} value={value} onChange={onChange} options={options} className={className} />;
}
