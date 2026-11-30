// Release 4, batch I (P24): whether AI suggestions are offered, and recording an accepted one.
import { useQuery } from '@tanstack/react-query';
import { useApi, useMe } from '../../app/context';
import type { Api } from '../../api';
import type { AiAcceptInput } from '../../api/types';

export const aiStatusKey = ['ai', 'status'] as const;

/** Whether AI suggestions are offered to the signed-in user (never for supplier users). */
export function useAiStatus() {
  const api = useApi();
  const me = useMe();
  const q = useQuery({ queryKey: aiStatusKey, queryFn: () => api.getAiStatus(), enabled: !me.isExternal, staleTime: 5 * 60_000, retry: false });
  return me.isExternal ? undefined : q.data;
}

/** Records the accepted suggestion after the record was saved; a failure here never blocks the user. */
export function recordAccepted(api: Api, input: AiAcceptInput): void {
  void api.recordAiAccepted(input).catch(() => undefined);
}

