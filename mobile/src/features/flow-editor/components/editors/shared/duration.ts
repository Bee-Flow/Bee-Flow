import { WAIT_UNIT_FACTOR, waitUnitFor } from '@/features/flow-editor/model/waitDuration';

import { msg, type Msg } from '../declarative/spec';

/** Use the same units for form waits, approval deadlines and reminder delays. */
export function durationMessage(seconds: number): Msg {
    if (seconds <= 0) return msg('automation_canvas.never', 'No deadline');
    const days = seconds % 86400 === 0;
    const unit = days ? 'days' : waitUnitFor(seconds);
    const n = seconds / (unit === 'days' ? 86400 : WAIT_UNIT_FACTOR[unit]);
    const word = n === 1 ? unit.slice(0, -1) : unit;
    return msg(`automation_canvas.${word}`, `{n} ${word}`, { n });
}
