import { apiJson } from '@/api/typedRequest';

export interface RetentionImpact {
    days: number;
    runs: number;
    goldens: number;
    fixtures: number;
    scenarios: number;
}

export async function previewRetention(id: string, days: number): Promise<RetentionImpact> {
    const key = 'GET /api/automation/{id}/retention-preview';
    const result = await apiJson<typeof key, RetentionImpact>(key, { params: { id }, query: { days } });
    const counts = [result.runs, result.goldens, result.scenarios, result.fixtures];
    if (!Number.isInteger(result.days) || result.days < 1 || result.days > days
        || !counts.every(value => Number.isInteger(value) && value >= 0)) {
        throw new Error('Invalid retention preview');
    }
    return result;
}
