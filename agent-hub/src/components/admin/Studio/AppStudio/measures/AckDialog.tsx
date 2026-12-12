/**
 * The confirmation a hand save on the Models tab needs before it is stored (useModelSave `ack`):
 * the lines of the check of the live app the server sent, each in the person's language. A change
 * of the calendar's zone is said with the zone it moves to; every other line (a measure a role
 * can now see, …) as the server's sentence. Confirmed, the save is sent again with those lines.
 */
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import { sayMsg } from '../tests/sayMsg';
import type { AckLine } from './measureApi';

/** The acknowledgement a change of the calendar's zone needs (server measureCalendarSave.mts ZONE_ACK). */
const ZONE_ACK = 'calendar.timeZone';

/** One line in the person's language; the zone line with the zone the save moves to. */
function ackLineText(line: AckLine, t: TranslateFn, zone?: string): string {
    if (line.key === ZONE_ACK && zone) {
        return t('studio_measures.calendar_zone_text', 'Every date is then counted as a day in {zone}, so totals per day, month and year can move, and the calendar is built again.', { zone });
    }
    return sayMsg(t, line.msg, line.text);
}

export interface AckDialogProps {
    lines: AckLine[] | null;
    /** The zone the calendar moves to, when the save changes it. */
    zone?: string;
    onConfirm: () => Promise<void>;
    onCancel: () => void;
}

export default function AckDialog({ lines, zone, onConfirm, onCancel }: AckDialogProps) {
    const { t } = useTranslation();
    const list = lines ?? [];
    const onlyZone = list.length > 0 && list.every((l) => l.key === ZONE_ACK);
    const texts = list.map((l) => ackLineText(l, t, zone)).filter(Boolean);
    return (
        <ConfirmDialog
            open={list.length > 0}
            title={onlyZone ? t('studio_measures.calendar_zone_title', 'Change the time zone?') : t('studio_measures.ack_title', 'Confirm this change?')}
            description={texts.length > 1
                ? <ul className="flex list-disc flex-col gap-1 pl-4">{texts.map((x) => <li key={x}>{x}</li>)}</ul>
                : texts[0]}
            confirmLabel={onlyZone ? t('studio_measures.calendar_zone_confirm', 'Change the time zone') : t('studio_measures.ack_confirm', 'Confirm and save')}
            cancelLabel={t('studio_measures.cancel', 'Cancel')}
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    );
}
