import { ChartScatter } from 'lucide-react';
import { analysisStep } from '../analysisStep';

export default analysisStep('predict', ChartScatter, 'Predict a value',
    'Estimate a number from examples with a known outcome.', 'predicts a number from examples');
