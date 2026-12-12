import type { ReactNode } from 'react';
import { ArrowRight, Boxes, Cable, Database, FileSpreadsheet, Globe, Inbox, Plug, Sparkles, Table2, type LucideIcon } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import type { SourceKind } from './sourceWizardModel';

type Choice = { id: SourceKind; title: string; note: string; icon: LucideIcon };

/** The same set of supported source types in the launcher, the Sources view and the first step. */
export function sourceChoices(t: TranslateFn): Choice[] {
    return [
        { id: 'file', title: t('studio_warehouse.wizard.kind.file', 'File'), icon: FileSpreadsheet,
            note: t('studio_workspace.file_note', 'Upload Excel, CSV, OpenDocument or JSON.') },
        { id: 'database', title: t('studio_warehouse.wizard.kind.database', 'Database'), icon: Database,
            note: t('studio_workspace.db_note', 'Select a PostgreSQL or Firebird table or view.') },
        { id: 'integration_tool', title: t('studio_warehouse.wizard.kind.integration', 'Integration'), icon: Boxes,
            note: t('studio_workspace.integration_note', 'Get rows from an app connected to Bee Flow.') },
        { id: 'rest', title: t('studio_warehouse.wizard.kind.rest', 'Web address'), icon: Globe,
            note: t('studio_workspace.rest_note', 'Read a REST API, including paginated results.') },
        { id: 'push', title: t('studio_warehouse.wizard.kind.push', 'Sent to you'), icon: Inbox,
            note: t('studio_workspace.push_note', 'Receive JSON rows at a protected address.') },
    ];
}

interface OptionProps {
    id: string; title: string; icon: LucideIcon; note: string; run: () => void; disabled?: boolean;
}

export function ChoiceButton({ id, title, icon: Icon, note, run, disabled }: OptionProps) {
    return (
        <button type="button" className="studio-choice" data-start={id} onClick={run} disabled={disabled}>
            <span className="studio-data-glyph"><Icon size={19} aria-hidden /></span>
            <span className="min-w-0">
                <strong className="block text-sm font-semibold">{title}</strong>
                <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">{note}</span>
            </span>
            <ArrowRight size={15} aria-hidden className="studio-choice-arrow" />
        </button>
    );
}

export function SourceChoices({ onChoose, disabled, children }: { onChoose: (id: SourceKind) => void; disabled?: boolean; children?: ReactNode }) {
    const { t } = useTranslation();
    return (
        <div className="studio-choices">
            {sourceChoices(t).map((item) => <ChoiceButton key={item.id} {...item} disabled={disabled} run={() => onChoose(item.id)} />)}
            {children}
        </div>
    );
}

export interface LibraryActions {
    warehouse: boolean;
    onAdd: (kind: SourceKind) => void;
    onTable: () => void;
    onConnect?: () => void;
    onExample?: () => void;
    disabled: boolean;
}

export function AppChoices({ warehouse, onAdd, onTable, onConnect, onExample, disabled, onBrowse }: LibraryActions & { onBrowse?: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="studio-choices">
            <ChoiceButton id="new" title={t('studio_workspace.new', 'Blank table')} icon={Table2} run={onTable} disabled={disabled}
                note={t('studio_workspace.new_note', 'Define fields, then add or paste rows in the app.')} />
            {warehouse ? <ChoiceButton id="upload" title={t('studio_table.map.empty.upload', 'Upload a file')} icon={FileSpreadsheet} run={() => onAdd('file')} disabled={disabled}
                note={t('studio_workspace.file_note', 'Upload Excel, CSV, OpenDocument or JSON.')} /> : null}
            {warehouse && onBrowse ? <ChoiceButton id="connect" title={t('studio_table.map.empty.connect', 'Connect a source')} icon={Cable} run={onBrowse} disabled={disabled}
                note={t('studio_workspace.connect_note', 'Use a database, web API, integration or incoming feed.')} /> : null}
            {onConnect ? <ConnectorChoice onConnect={onConnect} disabled={disabled} /> : null}
            {onExample ? <ChoiceButton id="example" title={t('studio_table.map.empty.example', 'Start from an example')} icon={Sparkles} disabled={disabled} run={onExample}
                note={t('studio_workspace.example_note', 'Draft a request for linked tables and fictional rows. Review it before sending.')} /> : null}
        </div>
    );
}

export function ConnectorChoice({ onConnect, disabled }: { onConnect: () => void; disabled?: boolean }) {
    const { t } = useTranslation();
    return <ChoiceButton id="connectors" title={t('studio_workspace.connector', 'App connector')} icon={Plug} run={onConnect} disabled={disabled}
        note={t('studio_workspace.connector_note', 'Use a mailbox, automation or action from a connected app.')} />;
}

export default function ConnectionLibrary({ onClose, ...actions }: LibraryActions & { onClose: () => void }) {
    const { t } = useTranslation();
    return (
        <Modal open onClose={onClose} size="lg" title={t('studio_table.map.add_data', 'Add data')}>
            <div className="studio-library">
                {actions.warehouse ? (
                    <>
                        <h3>{t('studio_workspace.load', 'Load data from a source')}</h3>
                        <p>{t('studio_workspace.load_note', 'Preview the columns, choose a key and test the load. After confirmation you can transform the rows and refresh them on a schedule.')}</p>
                        <SourceChoices onChoose={actions.onAdd} disabled={actions.disabled} />
                    </>
                ) : null}
                <h3>{t('studio_workspace.app_records', 'Work with app records')}</h3>
                <AppChoices {...actions} warehouse={false} />
            </div>
        </Modal>
    );
}
