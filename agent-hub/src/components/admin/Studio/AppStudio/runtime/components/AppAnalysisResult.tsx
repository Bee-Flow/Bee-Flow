import type { NodeProps } from './appNode.types';
import type { BindingInput } from '../resolveBinding.types';
import useTranslation from '@/hooks/useTranslation';
import { useRuntime } from '../RuntimeContext';
import { resolveBinding } from '../resolveBinding';
import { Skeleton } from '../uiBits';
import AnalysisResult from '../../analytics/AnalysisResult';

type Props = { label?: string | null; value?: BindingInput };

export default function AppAnalysisResult({ node }: NodeProps<Props>) {
    const { actionState, dataState, scope } = useRuntime();
    const { t } = useTranslation();
    const { value, isLoading, error } = resolveBinding(node.props?.value, { actionState, dataState, scope });
    if (isLoading) return <Skeleton className="h-24 w-full" />;
    if (error) return <p role="alert">{t('studio_analysis.run_failed')}</p>;
    return <AnalysisResult value={value} label={node.props?.label} />;
}
