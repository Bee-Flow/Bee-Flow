/**
 * The steps of an answer, grouped by what they were about: one row per step, or one row for the steps on one thing
 * that opens to them; a tap on a step opens its raw input and result. The activity card shows them above an answer
 * being written, "How I got this answer" under a finished one: the same rows in both places.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { groupSteps } from '@/features/chat/mirror/activityModel';
import type { Activity } from '@/features/chat/model/activity';
import type { ToolActivity } from '@/features/chat/model/types';

import { ActivityRow } from './ActivityRow';
import { ActivityRun } from './ActivityRun';
import { ToolOutputSheet } from './ToolOutputSheet';

export function ActivitySteps({ activity }: { activity: Activity }) {
    const t = useTranslation();
    const [sheet, setSheet] = useState<ToolActivity | null>(null);
    const { tools, rows, steps, statuses } = activity;
    return (
        <>
            {groupSteps(steps, statuses, t).map((group) => {
                if (group.kind === 'many') {
                    return <ActivityRun key={group.id} title={group.title} indices={group.indices} rows={rows} onOpen={(i) => setSheet(tools[i] ?? null)} />;
                }
                const row = rows[group.index];
                return row ? <ActivityRow key={tools[group.index]?.id ?? group.index} n={group.index + 1} row={row} onOpen={() => setSheet(tools[group.index] ?? null)} /> : null;
            })}
            <ToolOutputSheet tool={sheet} onClose={() => setSheet(null)} />
        </>
    );
}
