/**
 * The names of what Bee's conversation about an assignment can open (./useTaskConversation.ts): a tab, a setting, an
 * operation. The assignment page (./CoworkTaskView.tsx) maps each to a tab.
 */
import type { TaskTab } from './CoworkTaskTabs';
import type { SettingRowId } from './coworkTaskSettingsModel';

/** An operation Bee can be asked to do on an assignment. */
type TaskOperation = 'run' | 'pause' | 'resume';

export type OrbView = 'goal' | 'memory' | 'budget' | 'changes' | 'proof' | 'test' | 'compare' | TaskOperation | Exclude<TaskTab, 'settings'> | SettingRowId | 'edit' | 'actions' | 'overview' | 'review' | 'delete';

export const isSetting = (view: OrbView): view is SettingRowId => ['what', 'when', 'uses', 'sends'].includes(view);
