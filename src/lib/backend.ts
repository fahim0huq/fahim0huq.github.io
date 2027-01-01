// Talks to server/index.mjs and keeps one live copy of everything this person may see.
import { useSyncExternalStore } from "react";

export type Data = Record<string, unknown>;
export interface Row {
  id: string;
  data: Data;
}
export interface Op {
  op: "set" | "update" | "delete";
  path: string;
  data?: Data;
}
/** Becomes the server's own time. */
export const NOW = { $now: true };

export interface Session {
  user: { email: string; admin: boolean } | null;
  today: string;
  member?: Row | null;
  rows?: Record<string, Row[]>;
}
interface Store {
  session: Session | null;
  /** True after several failed tries with nothing to show. */
  failed: boolean;
}

let store: Store = { session: null, failed: false };
let raw = "";
const listeners = new Set<() => void>();
function set(next: Store) {
  store = next;
  listeners.forEach((f) => f());
}
export const useServer = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => store,
  );
export const serverToday = () =>
  store.session?.today ?? new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

export function friendly(e: unknown) {
  if (e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError"))
    return new Error("No answer from the server. Try again in a minute.");
  if (e instanceof TypeError) return new Error("You're offline. Check your connection.");
  return e instanceof Error ? e : new Error("Something went wrong. Please try again.");
}

// ---------- Reading ----------

let events: EventSource | null = null;
let loading: Promise<void> | null = null;
let again = false;
let misses = 0;

async function load() {
  try {
    const res = await fetch("/api/state", { signal: AbortSignal.timeout(90_000) });
    if (!res.ok) throw new Error("state");
    const text = await res.text();
    misses = 0;
    if (text !== raw || store.failed) {
      const session = JSON.parse(text) as Session;
      raw = text;
      set({ session, failed: false });
    }
    if (store.session?.user) listen();
    else {
      events?.close();
      events = null;
    }
  } catch {
    misses++;
    if (!store.session) {
      if (misses >= 4) set({ session: null, failed: true });
      window.setTimeout(() => void refresh(), 3000);
    }
  }
}
export async function refresh(): Promise<void> {
  if (loading) {
    // Something changed while an answer was already on its way, so ask once more after it.
    again = true;
    return loading;
  }
  loading = (async () => {
    do {
      again = false;
      await load();
    } while (again);
  })();
  await loading;
  loading = null;
}
function listen() {
  if (events && events.readyState !== EventSource.CLOSED) return;
  events = new EventSource("/api/events");
  events.onopen = () => void refresh();
  events.onmessage = () => void refresh();
}

export function startLive() {
  void refresh();
  const check = () => {
    if (document.visibilityState === "visible") void refresh();
  };
  window.setInterval(check, 60_000);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("online", check);
}

// ---------- Writing ----------

async function send<T>(path: string, body: BodyInit, type: string, wait: number): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: "POST",
    headers: { "content-type": type, "x-apptester": "1" },
    body,
    signal: AbortSignal.timeout(wait),
  });
  const answer = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401 && store.session?.user) void refresh();
  if (!res.ok) throw new Error(answer.error ?? "Something went wrong. Please try again.");
  return answer as T;
}
export const post = <T = unknown>(path: string, body: unknown) =>
  send<T>(path, JSON.stringify(body), "application/json", 90_000);
export const sendBytes = <T = unknown>(path: string, body: Blob) =>
  send<T>(path, body, "application/octet-stream", 300_000);
/** Writes everything together, or nothing. */
export async function commit(ops: Op[]) {
  await post("commit", { ops });
  await refresh();
}

// ---------- Account ----------

async function enter(path: string, body: unknown) {
  await post(path, body);
  await refresh();
}
export const logIn = (email: string, password: string) => enter("login", { email, password });
export const signUp = (name: string, email: string, password: string) =>
  enter("signup", { name, email, password });
export const resetPassword = (token: string, password: string) =>
  enter("reset", { token, password });
export const changePassword = (current: string, password: string) =>
  enter("password", { current, password });
export const logOut = () => enter("logout", {});
