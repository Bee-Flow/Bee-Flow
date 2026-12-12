import { UploadCloud } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import Labeled from './Labeled';
import './sourceWizard.css';

const FILE_ACCEPT = '.csv,.xlsx,.xls,.ods,.json';

export default function FilePicker({ onFile, busy }: { onFile: (file: File) => Promise<void>; busy: boolean }) {
    const { t } = useTranslation();
    return (
        <Labeled label={t('studio_warehouse.wizard.file', 'File (CSV, Excel, OpenDocument or JSON)')}>{(id) => (
            <div className="studio-wizard-file">
                <UploadCloud size={25} aria-hidden />
                <strong>{t('studio_workspace.drop_file', 'Drop a file here or choose a file')}</strong>
                <input id={id} type="file" accept={FILE_ACCEPT} disabled={busy} onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void onFile(file);
                    e.target.value = '';
                }} />
            </div>
        )}</Labeled>
    );
}
