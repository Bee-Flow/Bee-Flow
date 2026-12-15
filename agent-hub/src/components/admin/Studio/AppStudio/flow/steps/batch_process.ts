import { ListChecks } from 'lucide-react';
import { fileStep } from '../fileStep';

export default fileStep('batch_process', ListChecks, 'Process file queue',
    'Process, retry, cancel or resume a local batch of PDFs.', 'manages the local file queue');
