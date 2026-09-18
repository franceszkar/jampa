import type { LlmRuntime, ModelCatalog, ServiceStatus, SystemStatus } from './types';

async function request<T>(url: string, options?: RequestInit, timeout = 5000): Promise<T> {
  const response = await fetch(url, { ...options, cache: 'no-store', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error((await response.text()).slice(0, 500) || `HTTP ${response.status}`);
  return response.json() as Promise<T>;
}
export const managerApi = {
  status: (name: string) => request<ServiceStatus>(`/api/manager/api/services/${name}/status`),
  action: (name: string, action: string) => request<ServiceStatus>(`/api/manager/api/services/${name}/${action}`, { method: 'POST' }, 30_000),
  logs: (name: string) => request<{ lines: string[] }>(`/api/manager/api/services/${name}/logs`),
  models: () => request<ModelCatalog>('/api/manager/api/services/tts/models'),
  selectModel: (model: string) => request<{ selectedModel: string }>('/api/manager/api/services/tts/model', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }),
  }),
  profiles: () => request<{ profiles: Record<string, string[]>; lifecycleEnabled: boolean }>('/api/manager/api/profiles'),
  applyProfile: (profile: string) => request<{ profile: string }>(`/api/manager/api/profiles/${profile}`, { method: 'POST' }, 120_000),
  system: () => request<SystemStatus>('/api/manager/api/system', undefined, 6000),
};
export const llmApi = {
  runtime: () => request<LlmRuntime>('/api/llm/runtime', undefined, 2500),
  chat: (prompt: string) => request<{ requestId: string; content: string; model: string; usage: Record<string, number> }>('/api/llm/v1/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], metadata: { consumer: 'panel_test' } }),
  }, 300_000),
};
