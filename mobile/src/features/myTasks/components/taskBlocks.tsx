/**
 * My tasks as list blocks: the list grouped by project or by due date, or
 * the board's columns (To do, In progress, Done) one under the other. A row
 * says its project wherever the group does not.
 */

import React from 'react';

import type { TranslateFn } from '@/core/i18n';
import { byStatus, statusLabel, TaskRow, type MyTask, type MyTasksGroup } from '@/features/projectTasks';
import { cardRows, type Block } from '@/shared/patterns';
import { SectionLabel } from '@/shared/ui';

export interface RowHandlers {
    /** Whether I may tick tasks in this project (an editor or the owner). */
    canTick: (item: MyTask) => boolean;
    onTick: (item: MyTask) => void;
    onOpen: (item: MyTask) => void;
}

interface Group {
    key: string;
    label: string;
    items: readonly MyTask[];
}

function blocksOf(groups: readonly Group[], showProject: boolean, withStatus: boolean, h: RowHandlers): Block[] {
    return groups.flatMap((g) => [
        { key: `label:${g.key}`, gap: 'section' as const, render: () => <SectionLabel label={`${g.label} · ${g.items.length}`} /> },
        ...cardRows({
            key: g.key,
            rows: [...g.items],
            rowKey: (item) => item.task.id,
            gap: 'none',
            render: (item) => (
                <TaskRow
                    task={item.task}
                    projectName={showProject ? item.project.name : undefined}
                    withStatus={withStatus && item.task.status !== 'todo'}
                    canTick={h.canTick(item)}
                    onTick={() => h.onTick(item)}
                    onPress={() => h.onOpen(item)}
                />
            ),
        }),
    ]);
}

/** The list: one group per project (rows without the project's name) or per due window. */
export function listBlocks(groups: readonly MyTasksGroup[], showProject: boolean, h: RowHandlers): Block[] {
    return blocksOf(
        groups.map((g) => ({ key: g.id, label: g.title, items: g.items })),
        showProject,
        true,
        h,
    );
}

/** The board as a phone list: my tasks, finished ones too, by status. */
export function boardBlocks(items: readonly MyTask[], t: TranslateFn, h: RowHandlers): Block[] {
    return blocksOf(
        byStatus(items, (item) => item.task).map((g) => ({ key: g.status, label: statusLabel(t, g.status), items: g.items })),
        true,
        false,
        h,
    );
}
