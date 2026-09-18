export type ServiceState = 'checking' | 'stopped' | 'starting' | 'healthy' | 'unhealthy' | string;
export interface ServiceStatus {
  name: string; state: ServiceState; pid?: number | null; processRunning: boolean;
  health?: Record<string, unknown> | null; resources?: { cpuPercent?: number; memoryBytes?: number } | null;
  managedByThisInstance?: boolean; canControlExternal?: boolean;
}
export interface ModelCatalog { models: { id: string; name: string }[]; selectedModel: string; activeModel?: string; editable: boolean }
export interface SystemStatus { uptimeSeconds: number; system: { cpuPercent?: number; memoryUsedBytes?: number; memoryTotalBytes?: number; gpu?: { name: string; memoryUsedMb: number; memoryTotalMb: number; loadPercent: number; temperatureC: number } | null } }

export interface RuntimeRequest {
  requestId: string; status: string; model: string; consumer: string;
  guildId: string | null; channelId: string | null; userId: string | null; displayName: string | null;
  createdAt: string; startedAt: string | null; completedAt: string | null;
  messages: { role: string; content: string }[]; output: string | null; error: string | null;
  queueWaitMs: number | null; generationMs: number | null; totalMs: number | null;
}
export interface LlmRuntime {
  model: string; provider: string; modelState: string; inferenceState: string;
  uptimeSeconds: number; requestCount: number; queueLength: number;
  currentRequest: RuntimeRequest | null; queuedRequests: RuntimeRequest[]; recentRequests: RuntimeRequest[];
}
