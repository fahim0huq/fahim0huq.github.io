// Who may see and change what. Everything here runs on the server.

/** Test days follow Bangladesh time (UTC+6). */
export const today = (now = Date.now()) => new Date(now + 6 * 3600_000).toISOString().slice(0, 10);

export const PARTS = ["testers", "tasks", "assignments", "checkins", "pings", "issues"];
const text = (v, max) => typeof v === "string" && v.length <= max;
const only = (data, keys) => Object.keys(data).every((k) => keys.includes(k));
const ID = "[a-z0-9]{6,40}";
const EMAIL = "[^/\\s@]+@[^/\\s@]+";
const PATHS = [
  new RegExp(`^members/${EMAIL}$`),
  /^keys\/[0-9a-f]{40}$/,
  new RegExp(`^apps/${ID}$`),
  new RegExp(`^apps/${ID}/testers/${EMAIL}$`),
  new RegExp(`^apps/${ID}/(tasks|issues)/${ID}$`),
  new RegExp(`^apps/${ID}/assignments/${ID}_${EMAIL}$`),
  new RegExp(`^apps/${ID}/checkins/${EMAIL}_\\d{4}-\\d\\d-\\d\\d$`),
  new RegExp(`^apps/${ID}/pings/[A-Z0-9]{8}_\\d{4}-\\d\\d-\\d\\d_[\\w-]{1,60}$`),
  new RegExp(`^apps/${ID}/images/${ID}$`),
];
export const validPath = (path) => typeof path === "string" && PATHS.some((p) => p.test(path));

/** Is this person an approved, unpaused tester of this app? */
export function tests(docs, email, app) {
  return (
    docs.get(`members/${email}`)?.status === "active" && docs.has(`apps/${app}/testers/${email}`)
  );
}

/** May this tester make this one change? `next` is the whole document as it would become. */
export function testerMay(docs, email, op, next, now = Date.now()) {
  const [root, app, part, id] = op.path.split("/");
  if (root !== "apps" || !part || !tests(docs, email, app)) return false;
  if (docs.get(`apps/${app}`)?.status !== "active") return false;
  const old = docs.get(op.path);
  const ownShot = (shot) => docs.get(`apps/${app}/images/${shot}`)?.email === email;

  if (part === "assignments") {
    if (op.op !== "update" || old?.email !== email) return false;
    if (!only(op.data, ["status", "source", "note", "shot", "updatedAt"])) return false;
    if (!text(next.note, 5000) || !text(next.shot, 40)) return false;
    if (next.shot !== "" && next.shot !== old.shot && !ownShot(next.shot)) return false;
    const task = docs.get(`apps/${app}/tasks/${old.task}`);
    if (task?.kind === "link") return next.status === "done" && next.source === "auto";
    if (task?.kind !== "manual" || next.source !== "tester") return false;
    if (next.status === "blocked") return next.note.trim() !== "";
    if (next.status === "done") return !task.needs_proof || next.shot !== "";
    return next.status === "todo";
  }
  if (part === "checkins")
    return (
      op.op === "set" &&
      !old &&
      id === `${email}_${today(now)}` &&
      only(next, ["email", "day", "source"]) &&
      next.email === email &&
      next.day === today(now) &&
      ["tester", "auto"].includes(next.source)
    );
  if (part === "issues")
    return (
      op.op === "set" &&
      !old &&
      only(next, [
        "email",
        "task",
        "title",
        "details",
        "severity",
        "device",
        "shot",
        "status",
        "reply",
        "createdAt",
      ]) &&
      next.email === email &&
      text(next.title, 200) &&
      next.title.trim() !== "" &&
      text(next.details, 5000) &&
      next.details.trim() !== "" &&
      text(next.device, 1000) &&
      text(next.task, 40) &&
      text(next.shot, 40) &&
      (next.shot === "" || ownShot(next.shot)) &&
      ["low", "medium", "high"].includes(next.severity) &&
      next.status === "open" &&
      next.reply === ""
    );
  return false;
}

/** Everything this person is allowed to read, and nothing else. */
export function visible(docs, email, admin) {
  const out = {};
  const put = (key, id, data) => (out[key] ??= []).push({ id, data });
  if (admin) {
    out.members = [];
    out.keys = [];
    out.apps = [];
    for (const [path, data] of docs) {
      const [root, a, part, id] = path.split("/");
      if (!part) put(root, a, data);
      else if (PARTS.includes(part)) put(`${a}/${part}`, id, data);
      if (root === "apps" && !part) for (const p of PARTS) out[`${a}/${p}`] ??= [];
    }
    return out;
  }
  const me = docs.get(`members/${email}`);
  const mine = new Set((me?.apps ?? []).filter((app) => tests(docs, email, app)));
  for (const app of mine) for (const p of ["app", ...PARTS]) out[`${app}/${p}`] = [];
  for (const [path, data] of docs) {
    const [root, app, part, id] = path.split("/");
    if (root !== "apps" || !mine.has(app)) continue;
    if (!part) put(`${app}/app`, app, data);
    else if (part === "tasks" && docs.has(`apps/${app}/assignments/${id}_${email}`))
      put(`${app}/tasks`, id, data);
    else if (part === "testers" && id === email) put(`${app}/testers`, id, data);
    else if (part === "pings" && data.code === me.code)
      put(`${app}/pings`, id, { code: data.code, day: data.day, event: data.event });
    else if (["assignments", "checkins", "issues"].includes(part) && data.email === email)
      put(`${app}/${part}`, id, data);
  }
  return out;
}

/** Other documents that must go when one is deleted or reopened. Returns extra changes. */
export function follow(docs, op) {
  const extra = [];
  const drop = (test) => {
    for (const [path, data] of docs) if (test(path, data)) extra.push({ op: "delete", path });
  };
  const [root, a, part, id] = op.path.split("/");
  if (op.op === "delete" && root === "apps" && !part) {
    drop((p, d) => p.startsWith(`apps/${a}/`) || (p.startsWith("keys/") && d.app === a));
    for (const [path, d] of docs)
      if (path.startsWith("members/") && d.apps?.includes(a))
        extra.push({ op: "update", path, data: { apps: d.apps.filter((x) => x !== a) } });
  }
  // Someone who only leaves one app keeps the problems they reported, with their pictures.
  const leave = (app, email, everything) => {
    const code = docs.get(`members/${email}`)?.code;
    const parts = ["testers", "assignments", "checkins"].concat(
      everything ? ["issues", "images"] : [],
    );
    drop((p, d) => {
      const [, x, child] = p.split("/");
      return (
        x === app &&
        child &&
        p.startsWith("apps/") &&
        (child === "pings" ? d.code === code : parts.includes(child) && d.email === email)
      );
    });
  };
  if (op.op === "delete" && root === "members")
    for (const app of docs.get(op.path)?.apps ?? []) leave(app, a, true);
  if (op.op === "delete" && part === "testers") {
    leave(a, id, false);
    const m = docs.get(`members/${id}`);
    if (m)
      extra.push({
        op: "update",
        path: `members/${id}`,
        data: { apps: (m.apps ?? []).filter((x) => x !== a) },
      });
  }
  if (op.op === "delete" && part === "tasks")
    drop((p, d) => p.startsWith(`apps/${a}/assignments/`) && d.task === id);
  // Sending an event task back must also forget the event, so that it can happen again.
  if (op.op === "update" && part === "assignments" && op.data?.status === "todo") {
    const old = docs.get(op.path);
    const task = docs.get(`apps/${a}/tasks/${old?.task}`);
    const code = docs.get(`members/${old?.email}`)?.code;
    if (task?.kind === "event")
      drop(
        (p, d) => p.startsWith(`apps/${a}/pings/`) && d.code === code && d.event === task.event_key,
      );
  }
  return extra;
}
