import { useState } from 'react';
import { getServerImageModels, saveServerImageModels, type ServerImageModel } from '@/api/aiConfig';

export default function useServerImageModels() {
    const [saved, setSaved] = useState<ServerImageModel[] | null>(null);
    const [draft, setDraft] = useState<string[] | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const models = saved ?? [];
    const stored = models.filter(model => model.allowed).map(model => model.id);
    const allowed = draft ?? stored;
    const dirty = draft !== null && (stored.length !== draft.length || draft.some(id => !stored.includes(id)));

    const load = async () => {
        setLoadFailed(false);
        try {
            setSaved((await getServerImageModels()).models ?? []);
        } catch {
            setLoadFailed(true);
        }
    };
    const persist = async () => {
        try {
            const result = await saveServerImageModels(allowed);
            setSaved(result.models);
            setDraft(null);
            return null;
        } catch (error) {
            return error instanceof Error ? error.message : '';
        }
    };
    const toggle = (id: string) => {
        setDraft(allowed.includes(id) ? allowed.filter(value => value !== id) : [...allowed, id]);
    };

    return { models, allowed, loading: saved === null && !loadFailed, loadFailed, load, persist, dirty, toggle, discard: () => setDraft(null) };
}
