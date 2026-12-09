export interface RuntimePerformanceEvent {
  name: string;
  at: number;
  detail?: Record<string, string | number | boolean | null>;
}

export interface RuntimePerformanceRecorder {
  enabled: true;
  events: RuntimePerformanceEvent[];
  counters: Record<string, number>;
}

declare global {
  interface Window {
    __ER_PERF__?: RuntimePerformanceRecorder;
  }
}

function getRecorder(): RuntimePerformanceRecorder | undefined {
  return typeof window === 'undefined' ? undefined : window.__ER_PERF__;
}

export function performanceNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}

export function recordPerformanceEvent(
  name: string,
  detail?: RuntimePerformanceEvent['detail'],
): void {
  const recorder = getRecorder();
  if (!recorder) return;
  const event: RuntimePerformanceEvent = { name, at: performanceNow() };
  if (detail) event.detail = detail;
  recorder.events.push(event);
  if (recorder.events.length > 500) recorder.events.splice(0, recorder.events.length - 500);
}

export function recordPerformanceCounter(name: string, amount = 1): void {
  const recorder = getRecorder();
  if (!recorder) return;
  recorder.counters[name] = (recorder.counters[name] ?? 0) + amount;
}
