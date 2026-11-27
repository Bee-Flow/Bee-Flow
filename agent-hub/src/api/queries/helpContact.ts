// The organisation's own help contact, shown on the Help page of a self-hosted
// install (server/routes/ai/helpContact.js). Members read it; the
// organisation's admins set it.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '../typedRequest';

interface HelpContact { contact: string | null }

const helpContactKey = ['help-contact'] as const;

export function useHelpContact() {
    return useQuery<HelpContact>({
        queryKey: helpContactKey,
        retry: false,
        queryFn: () => apiJson<'GET /ai/help-contact', HelpContact>('GET /ai/help-contact'),
    });
}

export function useSetHelpContact() {
    const qc = useQueryClient();
    return useMutation<HelpContact, Error, string>({
        mutationFn: (contact) => apiJson<'PUT /ai/help-contact', HelpContact>('PUT /ai/help-contact', { body: { contact } }),
        onSuccess: (saved) => { qc.setQueryData(helpContactKey, saved); },
    });
}
