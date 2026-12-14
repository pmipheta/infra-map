import { describe, expect, it } from "vitest";

import { createMetricsCache } from "./metricsCache.js";

describe("createMetricsCache", () => {
  it("returns nothing until the first refresh", () => {
    const cache = createMetricsCache(async () => ({ a: 1 }), { ttlMs: 1000 });

    expect(cache.get()).toEqual({ value: null, stale: true });
  });

  it("stores the loaded value and reports it as fresh", async () => {
    let clock = 100;
    const cache = createMetricsCache(async () => ({ a: 1 }), {
      ttlMs: 1000,
      now: () => clock,
    });

    const value = await cache.refresh();

    expect(value).toEqual({ a: 1 });
    expect(cache.get()).toEqual({ value: { a: 1 }, stale: false });
  });

  it("marks the value stale after the TTL has elapsed", async () => {
    let clock = 100;
    const cache = createMetricsCache(async () => ({ a: 1 }), {
      ttlMs: 1000,
      now: () => clock,
    });

    await cache.refresh();
    clock += 1001;

    expect(cache.get().stale).toBe(true);
  });

  it("shares one loader call between concurrent refresh() calls", async () => {
    let calls = 0;
    let release!: (value: { a: number }) => void;
    const loader = () => {
      calls += 1;
      return new Promise<{ a: number }>((resolve) => {
        release = resolve;
      });
    };
    const cache = createMetricsCache(loader, { ttlMs: 1000 });

    const first = cache.refresh();
    const second = cache.refresh();

    expect(calls).toBe(1);
    release({ a: 2 });
    await expect(first).resolves.toEqual({ a: 2 });
    await expect(second).resolves.toEqual({ a: 2 });
    expect(calls).toBe(1);
  });

  it("allows a new load after the previous one finished", async () => {
    let calls = 0;
    const cache = createMetricsCache(async () => ({ n: ++calls }), { ttlMs: 0 });

    await cache.refresh();
    await cache.refresh();

    expect(calls).toBe(2);
  });

  it("keeps the old value when a refresh fails and allows retrying", async () => {
    let fail = false;
    const cache = createMetricsCache(async () => {
      if (fail) throw new Error("docker down");
      return { ok: true };
    }, { ttlMs: 1000 });

    await cache.refresh();
    fail = true;
    await expect(cache.refresh()).rejects.toThrow("docker down");

    expect(cache.get().value).toEqual({ ok: true });

    fail = false;
    await expect(cache.refresh()).resolves.toEqual({ ok: true });
  });

  it("treats an empty object as a cached value, not a miss", async () => {
    const cache = createMetricsCache(async () => ({}), { ttlMs: 1000 });

    await cache.refresh();

    expect(cache.get().value).toEqual({});
    expect(cache.get().stale).toBe(false);
  });
});
