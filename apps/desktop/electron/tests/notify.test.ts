// <wtl> project: c4 | file: apps/desktop/electron/tests/notify.test.ts | author: watchthelight </wtl>
// @vitest-environment node
// The notifier: it seeds quietly on the first snapshot, fires once when a session newly needs you,
// folds a burst within the window into one toast, stays quiet when turned off or unsupported, and
// fires again when a session leaves and comes back.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MakeToast, ToastSpec } from "../notify.js";
import { Notifier, readNotifyEnabled } from "../notify.js";

interface FakeToast {
  spec: ToastSpec;
  clicks: Array<() => void>;
  shown: number;
}

function maker(): { make: MakeToast; toasts: FakeToast[] } {
  const toasts: FakeToast[] = [];
  const make: MakeToast = (spec) => {
    const toast: FakeToast = { spec, clicks: [], shown: 0 };
    toasts.push(toast);
    return {
      show() {
        toast.shown += 1;
      },
      onClick(listener) {
        toast.clicks.push(listener);
      },
    };
  };
  return { make, toasts };
}

/** A sessions document with one session per [id, name, state]. */
function snap(...sessions: Array<[string, string, string]>): { sessions: Array<Record<string, unknown>> } {
  return {
    sessions: sessions.map(([id, name, state]) => ({ id, name, state: { state } })),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the notification toggle in the preferences", () => {
  it("reads on unless the file turns it off", () => {
    expect(readNotifyEnabled({})).toBe(true);
    expect(readNotifyEnabled({ notifications: {} })).toBe(true);
    expect(readNotifyEnabled({ notifications: { enabled: true } })).toBe(true);
    expect(readNotifyEnabled({ notifications: { enabled: false } })).toBe(false);
    expect(readNotifyEnabled({ notifications: { enabled: "no" } })).toBe(true);
    expect(readNotifyEnabled(null)).toBe(true);
  });
});

describe("the notifier", () => {
  it("seeds quietly: a session already waiting at the first snapshot fires nothing", () => {
    const { make, toasts } = maker();
    const seen: Array<string | null> = [];
    const notifier = new Notifier({ make, onActivate: (id) => seen.push(id) });
    notifier.observe(snap(["a", "proj-alpha", "waiting_permission"]));
    vi.advanceTimersByTime(5000);
    expect(toasts).toHaveLength(0);
  });

  it("fires once when a session newly needs you, and the click selects it", () => {
    const { make, toasts } = maker();
    const seen: Array<string | null> = [];
    const notifier = new Notifier({ make, onActivate: (id) => seen.push(id) });
    notifier.observe(snap(["a", "proj-alpha", "working"]));
    notifier.observe(snap(["a", "proj-alpha", "waiting_permission"]));
    expect(toasts).toHaveLength(0);
    vi.advanceTimersByTime(2000);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.spec).toEqual({ title: "proj-alpha", body: "needs permission" });
    expect(toasts[0]?.shown).toBe(1);
    toasts[0]?.clicks.forEach((click) => click());
    expect(seen).toEqual(["a"]);
  });

  it("folds a burst within the window into one toast, and the click only focuses", () => {
    const { make, toasts } = maker();
    const seen: Array<string | null> = [];
    const notifier = new Notifier({ make, onActivate: (id) => seen.push(id) });
    notifier.observe(snap(["a", "alpha", "working"], ["b", "beta", "working"], ["c", "gamma", "working"]));
    notifier.observe(snap(["a", "alpha", "waiting_permission"], ["b", "beta", "working"], ["c", "gamma", "working"]));
    vi.advanceTimersByTime(1000);
    notifier.observe(snap(["a", "alpha", "waiting_permission"], ["b", "beta", "failed"], ["c", "gamma", "waiting_user_input"]));
    vi.advanceTimersByTime(1000);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.spec.title).toBe("C4");
    expect(toasts[0]?.spec.body).toBe("3 sessions need you: alpha, beta, gamma");
    toasts[0]?.clicks.forEach((click) => click());
    expect(seen).toEqual([null]);
  });

  it("stays quiet while turned off, then only fires for arrivals after it is back on", () => {
    const { make, toasts } = maker();
    const notifier = new Notifier({ make, onActivate: () => undefined });
    notifier.observe(snap(["a", "alpha", "working"]));
    notifier.configure(false);
    notifier.observe(snap(["a", "alpha", "waiting_permission"]));
    vi.advanceTimersByTime(2000);
    expect(toasts).toHaveLength(0);
    // back on: the session already waiting is not re-announced, a new one is
    notifier.configure(true);
    notifier.observe(snap(["a", "alpha", "waiting_permission"], ["b", "beta", "failed"]));
    vi.advanceTimersByTime(2000);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.spec).toEqual({ title: "beta", body: "failed" });
  });

  it("fires again when a session leaves the waiting state and comes back", () => {
    const { make, toasts } = maker();
    const notifier = new Notifier({ make, onActivate: () => undefined });
    notifier.observe(snap(["a", "alpha", "idle"]));
    notifier.observe(snap(["a", "alpha", "waiting_permission"]));
    vi.advanceTimersByTime(2000);
    notifier.observe(snap(["a", "alpha", "working"]));
    notifier.observe(snap(["a", "alpha", "waiting_permission"]));
    vi.advanceTimersByTime(2000);
    expect(toasts).toHaveLength(2);
  });

  it("never fires where the platform cannot show a notification", () => {
    const { make, toasts } = maker();
    const notifier = new Notifier({ make, onActivate: () => undefined, supported: false });
    notifier.observe(snap(["a", "alpha", "working"]));
    notifier.observe(snap(["a", "alpha", "waiting_permission"]));
    vi.advanceTimersByTime(2000);
    expect(toasts).toHaveLength(0);
  });

  it("drops a pending toast when disposed", () => {
    const { make, toasts } = maker();
    const notifier = new Notifier({ make, onActivate: () => undefined });
    notifier.observe(snap(["a", "alpha", "working"]));
    notifier.observe(snap(["a", "alpha", "waiting_permission"]));
    notifier.dispose();
    vi.advanceTimersByTime(2000);
    expect(toasts).toHaveLength(0);
  });
});
