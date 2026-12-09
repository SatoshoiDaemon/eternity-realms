import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  performanceNow,
  recordPerformanceCounter,
  recordPerformanceEvent,
} from './runtime-metrics';

afterEach(() => {
  delete window.__ER_PERF__;
  vi.unstubAllGlobals();
});

describe('optional runtime performance recorder', () => {
  it('adds no recorder when profiling is disabled', () => {
    recordPerformanceEvent('startup.begin');
    recordPerformanceCounter('startup.calls');
    expect(window.__ER_PERF__).toBeUndefined();
  });

  it('uses a wall clock when the high resolution performance API is unavailable', () => {
    vi.stubGlobal('performance', undefined);
    expect(performanceNow()).toBeGreaterThan(0);
  });

  it('records timed events and counters only when the recorder is enabled', () => {
    window.__ER_PERF__ = { enabled: true, events: [], counters: {} };
    recordPerformanceEvent('sqlite.ready', { durationMs: 12.5, restored: true });
    recordPerformanceCounter('react.commits');
    recordPerformanceCounter('react.commits', 2);

    expect(window.__ER_PERF__.events).toHaveLength(1);
    expect(window.__ER_PERF__.events[0]).toMatchObject({
      name: 'sqlite.ready',
      detail: { durationMs: 12.5, restored: true },
    });
    expect(window.__ER_PERF__.events[0]?.at).toEqual(expect.any(Number));
    expect(window.__ER_PERF__.counters).toEqual({ 'react.commits': 3 });
  });

  it('keeps only the latest five hundred profiling events', () => {
    window.__ER_PERF__ = { enabled: true, events: [], counters: {} };
    for (let index = 0; index < 1_000; index += 1) recordPerformanceEvent(`event.${index}`);

    expect(window.__ER_PERF__.events).toHaveLength(500);
    expect(window.__ER_PERF__.events[0]?.name).toBe('event.500');
    expect(window.__ER_PERF__.events.at(-1)?.name).toBe('event.999');
  });
});
