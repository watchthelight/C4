// <wtl> project: c4 | file: apps/desktop/electron/notify.ts | author: watchthelight </wtl>
// OS notifications, from the main process. When a session the window did not yet know to need you
// starts needing you (waiting for permission, waiting for input, or failed), a notification goes
// out; several within two seconds become one, so a burst of sessions is a single line, not a
// stack. The first snapshot only seeds the set of sessions already needing you, so opening the app
// to sessions that are already waiting is quiet. A click brings the main window forward and, for a
// single session, selects it. The toast itself is injected, so the core logic carries no Electron.

/** The text a toast carries. */
export interface ToastSpec {
  title: string;
  body: string;
}

/** One notification: shown once, with a click handler. */
export interface Toast {
  show(): void;
  onClick(listener: () => void): void;
}

/** Builds a toast from its text; the default in main.ts wraps Electron's `Notification`. */
export type MakeToast = (spec: ToastSpec) => Toast;

/** The states that mean a session needs you, and the short phrase each gets in a toast. */
const PHRASE: Readonly<Record<string, string>> = {
  waiting_permission: "needs permission",
  waiting_user_input: "needs input",
  failed: "failed",
};

/** A session that needs you, as the notifier tracks it. */
interface Attention {
  id: string;
  name: string;
  phrase: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The sessions in `data` that need you, by id, from one `sessions` event's document. */
function attentionOf(data: unknown): Map<string, Attention> {
  const out = new Map<string, Attention>();
  if (!isRecord(data) || !Array.isArray(data.sessions)) {
    return out;
  }
  for (const session of data.sessions) {
    if (!isRecord(session) || typeof session.id !== "string") {
      continue;
    }
    const state = isRecord(session.state) && typeof session.state.state === "string" ? session.state.state : "";
    const phrase = PHRASE[state];
    if (phrase === undefined) {
      continue;
    }
    const name = typeof session.name === "string" && session.name !== "" ? session.name : `session ${session.id.slice(0, 8)}`;
    out.set(session.id, { id: session.id, name, phrase });
  }
  return out;
}

/** The body for several sessions at once: the count, then the first few names. */
function summary(items: readonly Attention[]): string {
  const names = items.slice(0, 3).map((item) => item.name);
  const list = items.length > 3 ? `${names.join(", ")}, ...` : names.join(", ");
  return `${items.length} sessions need you: ${list}`;
}

/** True when the `notifications` section of `doc` leaves notifications on; on is the default. */
export function readNotifyEnabled(doc: unknown): boolean {
  const n = isRecord(doc) && isRecord(doc.notifications) ? doc.notifications : {};
  return n.enabled !== false;
}

export interface NotifierOptions {
  make: MakeToast;
  /** Called on a click: the session's id for one, null for several. */
  onActivate(id: string | null): void;
  /** False when the platform cannot show a notification; the notifier then stays quiet. */
  supported?: boolean;
  /** Whether to fire at all; the saved toggle. On by default. */
  enabled?: boolean;
  /** How long arrivals gather before one toast goes out; 2000 ms by default. */
  coalesceMs?: number;
}

/** The default gather window: a burst of sessions within this many ms is one toast. */
export const COALESCE_MS = 2000;

export class Notifier {
  private readonly make: MakeToast;
  private readonly onActivate: (id: string | null) => void;
  private readonly supported: boolean;
  private readonly coalesceMs: number;
  private enabled: boolean;
  private seeded = false;
  private prev = new Set<string>();
  private readonly queue = new Map<string, Attention>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: NotifierOptions) {
    this.make = options.make;
    this.onActivate = options.onActivate;
    this.supported = options.supported ?? true;
    this.coalesceMs = options.coalesceMs ?? COALESCE_MS;
    this.enabled = options.enabled ?? true;
  }

  /** Turn firing on or off; turning it off drops whatever was waiting. */
  configure(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clear();
    }
  }

  /** Take one `sessions` document: seed on the first, then queue whoever newly needs you. */
  observe(data: unknown): void {
    const current = attentionOf(data);
    const arrivals: Attention[] = [];
    if (this.seeded) {
      for (const [id, attention] of current) {
        if (!this.prev.has(id)) {
          arrivals.push(attention);
        }
      }
    }
    this.seeded = true;
    this.prev = new Set(current.keys());
    if (!this.enabled || !this.supported || arrivals.length === 0) {
      return;
    }
    for (const attention of arrivals) {
      this.queue.set(attention.id, attention);
    }
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.flush();
      }, this.coalesceMs);
    }
  }

  private flush(): void {
    this.timer = null;
    const items = [...this.queue.values()];
    this.queue.clear();
    const [first, ...rest] = items;
    if (first === undefined) {
      return;
    }
    const spec: ToastSpec =
      rest.length === 0 ? { title: first.name, body: first.phrase } : { title: "C4", body: summary(items) };
    const id = rest.length === 0 ? first.id : null;
    const toast = this.make(spec);
    toast.onClick(() => {
      this.onActivate(id);
    });
    toast.show();
  }

  private clear(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.queue.clear();
  }

  /** On the way out: drop any pending toast and timer. */
  dispose(): void {
    this.clear();
  }
}
