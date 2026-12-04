import { Plus, TriangleAlert } from 'lucide-react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import OwnDataIntro from './OwnDataIntro';
import type { CustomDataType, ShieldLists, SwitchCol } from './ownDataModel';
import { LIMITS, switchesFor } from './ownDataModel';
import OwnDataRow from './OwnDataRow';
import OwnDataTable from './OwnDataTable';
import { Card, Note } from './ui';

/**
 * The Enterprise view of "Your own data" once the org has types: all of
 * them in one table, with the same three switches as the built-in kinds.
 * An org without any gets the starters instead (OwnDataLanding).
 */

export interface TypeErrorEntry { id: string; field?: string; code?: string; message?: string }

interface OwnDataListProps {
    types: CustomDataType[];
    lists: ShieldLists;
    canBlockExternal: boolean;
    readOnly: boolean;
    automations: boolean;
    guardDown: boolean;
    typeErrors: TypeErrorEntry[];
    note: string | null;
    onAdd: () => void;
    onEdit: (id: string) => void;
    onTest: (id: string) => void;
    onRemove: (id: string) => void;
    onSwitch: (id: string, col: SwitchCol, on: boolean) => void;
    t: TranslateFn;
}

function OwnDataList(props: OwnDataListProps) {
    const {
        types, lists, canBlockExternal, readOnly, automations, guardDown, typeErrors, note, onAdd, onEdit, onTest, onRemove, onSwitch, t,
    } = props;
    const errorFor = (id: string) => typeErrors.find(e => e.id === id)?.message || null;
    const aiDown = guardDown && types.some(x => x.method === 'ai');
    const add = readOnly ? null : (
        <Button variant="primary" size="sm" icon={Plus} onClick={onAdd} disabled={types.length >= LIMITS.types}>
            {t('shield_data.add_type', 'Add a type')}
        </Button>
    );

    return (
        <Card className="flex flex-col min-h-0 overflow-hidden">
            <div className="flex flex-col gap-3 px-6 pt-5 pb-4">
                <OwnDataIntro automations={automations} action={add} t={t} />
                {note && <p role="status" className={cx('m-0 font-medium text-[var(--success-ink)]', TEXT_SM)}>{note}</p>}
                {aiDown && (
                    <Note Icon={TriangleAlert} tone="warn">
                        {t('shield_data.ai_down_note', 'Types recognised by AI find nothing while the detection service is not running. Lists of words and fixed formats keep working.')}
                    </Note>
                )}
            </div>
            <OwnDataTable caption={t('shield_data.table_caption', 'Your own kinds of data, how each is found, and where it is hidden.')} t={t}>
                {types.map(type => (
                    <OwnDataRow
                        key={type.id}
                        type={type}
                        switches={switchesFor(lists, type.id)}
                        onSwitch={(col, on) => onSwitch(type.id, col, on)}
                        licensed
                        canBlockExternal={canBlockExternal}
                        readOnly={readOnly}
                        error={errorFor(type.id)}
                        actions={readOnly ? {} : {
                            onTest: () => onTest(type.id),
                            onEdit: () => onEdit(type.id),
                            onRemove: () => onRemove(type.id),
                        }}
                        t={t}
                    />
                ))}
            </OwnDataTable>
        </Card>
    );
}

export default OwnDataList;
