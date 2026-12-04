// A file is added where a file of its name already is: a new version of that file, or a separate file? Cancel (or
// Escape) leaves this file out.
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';

export type SameNameAnswer = 'version' | 'separate' | 'skip';

export default function SameNameQuestion({ name, onAnswer }: { name: string; onAnswer: (answer: SameNameAnswer) => void }) {
    const { t } = useTranslation();
    return (
        <Dialog open onClose={() => onAnswer('skip')} title={t('documents_overview.same_name.title', 'A new version of "{name}" or a separate file?', { name })}
            description={t('documents_overview.same_name.text', 'A file with this name is already here. A new version keeps the earlier ones, so you can go back to them.')}>
            <div className="flex flex-wrap gap-2" data-testid="same-name-question">
                <Button variant="primary" onClick={() => onAnswer('version')}>{t('documents_overview.same_name.version', 'New version')}</Button>
                <Button variant="secondary" onClick={() => onAnswer('separate')}>{t('documents_overview.same_name.separate', 'Separate file')}</Button>
            </div>
        </Dialog>
    );
}
