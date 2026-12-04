import { useId } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { HINT, LABEL } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD } from '@/ui/cx';
import { AZURE_IMAGE_MODEL_SUGGESTIONS, MAX_DEPLOYMENT_NAME, MAX_IMAGE_DEPLOYMENTS, MAX_IMAGE_PRICE, emptyImageRow } from './azureImageRows';
import type { AzureImageRow } from './azureImageRows';

interface AzureImageDeploymentsProps {
    rows: AzureImageRow[];
    onChange: (rows: AzureImageRow[]) => void;
}

/**
 * The image deployments of the Azure provider: deployment name, the model
 * behind it (a suggestion list, any text allowed) and the price of one image.
 * Saved with the form's own Save.
 */
export default function AzureImageDeployments({ rows, onChange }: AzureImageDeploymentsProps) {
    const { t } = useTranslation();
    const listId = useId();
    const update = (key: string, patch: Partial<AzureImageRow>) => onChange(rows.map(r => (r.key === key ? { ...r, ...patch } : r)));
    const remove = (key: string) => onChange(rows.filter(r => r.key !== key));
    const deploymentLabel = t('azure_image_deployments.deployment', 'Deployment name');
    const modelLabel = t('azure_image_deployments.model', 'Model');
    const priceLabel = t('azure_image_deployments.price', 'Price per image (€)');

    return (
        <div className="space-y-2 pt-1">
            <p className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('azure_image_deployments.title', 'Image deployments')}</p>
            <datalist id={listId}>
                {AZURE_IMAGE_MODEL_SUGGESTIONS.map(m => <option key={m} value={m} />)}
            </datalist>
            {rows.length > 0 && (
                <div className="hidden sm:grid grid-cols-[1fr_1fr_7rem_2.25rem] gap-2">
                    <span className={LABEL}>{deploymentLabel}</span>
                    <span className={LABEL}>{modelLabel}</span>
                    <span className={LABEL}>{priceLabel}</span>
                </div>
            )}
            {rows.map((row, i) => (
                <div key={row.key} className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_7rem_2.25rem] gap-2 items-center">
                    <TextField
                        type="text"
                        value={row.deployment}
                        maxLength={MAX_DEPLOYMENT_NAME}
                        onChange={e => update(row.key, { deployment: e.target.value })}
                        placeholder={t('azure_image_deployments.deployment_placeholder', 'e.g. images-prod')}
                        aria-label={`${deploymentLabel} ${i + 1}`}
                        className="col-span-2 w-full sm:col-span-1"
                    />
                    <TextField
                        type="text"
                        list={listId}
                        value={row.model}
                        maxLength={MAX_DEPLOYMENT_NAME}
                        onChange={e => update(row.key, { model: e.target.value })}
                        placeholder={t('azure_image_deployments.model_placeholder', 'e.g. gpt-image-1.5')}
                        aria-label={`${modelLabel} ${i + 1}`}
                        className="col-span-2 w-full sm:col-span-1"
                    />
                    <TextField
                        type="number"
                        min="0"
                        max={MAX_IMAGE_PRICE}
                        step="0.001"
                        inputMode="decimal"
                        value={row.price}
                        onChange={e => update(row.key, { price: e.target.value })}
                        placeholder={t('azure_image_deployments.price_placeholder', 'Not set')}
                        aria-label={`${priceLabel} ${i + 1}`}
                        className="w-full"
                    />
                    <IconButton
                        icon={Trash2}
                        onClick={() => remove(row.key)}
                        label={t('azure_image_deployments.remove', 'Remove deployment {n}', { n: i + 1 })}
                        className="justify-self-end"
                    />
                </div>
            ))}
            {rows.length < MAX_IMAGE_DEPLOYMENTS && (
                <Button variant="ghost" size="sm" icon={Plus} onClick={() => onChange([...rows, emptyImageRow()])}>
                    {t('azure_image_deployments.add', 'Add image deployment')}
                </Button>
            )}
            <p className={HINT}>
                {t('azure_image_deployments.hint', 'Uses the endpoint and key above. Supported models: gpt-image and MAI-Image (FLUX is not). The price per image is what Usage shows for each image; leave it empty to record no cost.')}
            </p>
        </div>
    );
}
