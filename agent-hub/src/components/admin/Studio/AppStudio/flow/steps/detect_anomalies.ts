import { ScanSearch } from 'lucide-react';
import { analysisStep } from '../analysisStep';

export default analysisStep('detect_anomalies', ScanSearch, 'Detect anomalies',
    'Find unusually high or low values in a table or within groups.', 'flags unusual values for review');
