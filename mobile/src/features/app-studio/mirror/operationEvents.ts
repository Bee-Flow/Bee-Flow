/** More specific than a generic click or change, in both the editor and action list. */
export function operationEvent(t: (key: string, english: string) => string, type: unknown, event: string) {
    if (type === 'resource_planner' && event === 'onCardMove') return t('studio_operations.when_move', 'When a booking moves');
    if (type === 'resource_planner' && event === 'onClick') return t('studio_operations.when_slot', 'When someone adds a booking');
    if (type === 'estimate_sheet' && event === 'onChange') return t('studio_operations.when_line', 'When a line is saved');
    if (type === 'work_queue' && event === 'onChange') return t('studio_operations.when_finish', 'When someone uses the task action');
    return null;
}
