import { ScanText } from 'lucide-react';
import { fileStep } from '../fileStep';

export default fileStep('pdf_ocr', ScanText, 'Read PDF text',
    'Read text and positions on PDF pages, including scans, in this browser.', 'reads text from PDF pages');
