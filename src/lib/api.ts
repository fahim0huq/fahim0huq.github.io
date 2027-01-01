import { commit as save, NOW, post, sendBytes, serverToday, type Op } from "./backend";
import type { App, Assignment, PortalData, Task } from "./portal";

export { copyText as copy };
async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}

function random(letters: string, length: number) {
  // Reject values past the last full cycle so that every letter is equally likely.
  const max = 256 - (256 % letters.length);
  let out = "";
  while (out.length < length)
    for (const n of crypto.getRandomValues(new Uint8Array(length)))
      if (n < max && out.length < length) out += letters[n % letters.length];
  return out;
}
export const newId = () => random("abcdefghijkmnpqrstuvwxyz23456789", 16);
const newKey = () => random("0123456789abcdef", 40);

const blank = { status: "todo", source: "", note: "", shot: "", updatedAt: NOW };
const assignment = (app: string, task: string, email: string): Op => ({
  op: "set",
  path: `apps/${app}/assignments/${task}_${email}`,
  data: { task, email, ...blank },
});

// ---------- Admin ----------

export type AppInput = Omit<App, "id" | "created_at">;
const checklist: Omit<Task, "id" | "app_id" | "sort_order">[] = [
  {
    title: "Join the closed test",
    instructions: "Use the same Google account you were invited with.",
    kind: "link",
    link_target: "optin",
    custom_url: "",
    event_key: "",
    needs_proof: false,
  },
  {
    title: "Install the app",
    instructions: "Install the latest version.",
    kind: "link",
    link_target: "install",
    custom_url: "",
    event_key: "",
    needs_proof: false,
  },
  {
    title: "Open the app every day",
    instructions: "",
    kind: "daily",
    link_target: "",
    custom_url: "",
    event_key: "",
    needs_proof: false,
  },
  {
    title: "Try every main screen",
    instructions: "Open each main screen and check that it works.",
    kind: "manual",
    link_target: "",
    custom_url: "",
    event_key: "",
    needs_proof: false,
  },
  {
    title: "Send one screenshot of anything odd",
    instructions: "Anything that looks wrong, slow or confusing.",
    kind: "manual",
    link_target: "",
    custom_url: "",
    event_key: "",
    needs_proof: true,
  },
  {
    title: "Share your overall feedback",
    instructions: "Write how the app felt to use.",
    kind: "manual",
    link_target: "",
    custom_url: "",
    event_key: "",
    needs_proof: false,
  },
];
const taskData = ({ id: _id, app_id: _app, ...rest }: Task) => rest;

export async function createApp(id: string, input: AppInput, standard: boolean) {
  const key = newKey();
  const ops: Op[] = [
    { op: "set", path: `apps/${id}`, data: { ...input, createdAt: NOW } },
    { op: "set", path: `keys/${key}`, data: { app: id } },
  ];
  if (standard)
    checklist
      // Without a Play link there is no closed test to join.
      .filter((t) => t.link_target !== "optin" || input.optin_url)
      .forEach((t, i) => {
        const target =
          t.link_target === "install" && !input.install_url && input.build_id
            ? "apk"
            : t.link_target;
        ops.push({
          op: "set",
          path: `apps/${id}/tasks/${newId()}`,
          data: { ...t, link_target: target, sort_order: i },
        });
      });
  await save(ops);
}
export const updateApp = (id: string, input: AppInput) =>
  save([{ op: "update", path: `apps/${id}`, data: { ...input } }]);

// The server also removes everything that belonged to it.
export const deleteApp = (app: App) => save([{ op: "delete", path: `apps/${app.id}` }]);
export const replaceKey = (d: PortalData, appId: string) =>
  save([
    ...d.keys
      .filter((k) => k.app_id === appId)
      .map((k): Op => ({ op: "delete", path: `keys/${k.api_key}` })),
    { op: "set", path: `keys/${newKey()}`, data: { app: appId } },
  ]);

function joinOps(d: PortalData, appId: string, email: string): Op[] {
  return [
    {
      op: "set",
      path: `apps/${appId}/testers/${email}`,
      data: { email, joinedOn: serverToday() },
    },
    ...d.tasks.filter((t) => t.app_id === appId).map((t) => assignment(appId, t.id, email)),
  ];
}
/** Gives people access to these apps. Someone who was waiting is approved at the same time. */
export async function addTesters(d: PortalData, emails: string[], appIds: string[]) {
  const ops: Op[] = [];
  for (const email of emails) {
    const m = d.members.find((x) => x.id === email);
    if (!m) continue;
    const fresh = appIds.filter((a) => !m.apps.includes(a));
    ops.push({
      op: "update",
      path: `members/${email}`,
      data: {
        apps: [...m.apps, ...fresh],
        ...(m.status === "pending" ? { status: "active" } : {}),
      },
    });
    for (const a of fresh) ops.push(...joinOps(d, a, email));
  }
  if (ops.length) await save(ops);
}
export const updateMember = (email: string, data: { name?: string; status?: string }) =>
  save([{ op: "update", path: `members/${email}`, data }]);
export const removeFromApp = (appId: string, email: string) =>
  save([{ op: "delete", path: `apps/${appId}/testers/${email}` }]);
export const removeMember = (email: string) => save([{ op: "delete", path: `members/${email}` }]);
/** A one-time link that lets a tester choose a new password. Works for 24 hours. */
export async function resetLink(email: string) {
  const { token } = await post<{ token: string }>("reset-link", { email });
  return `${window.location.origin}/#/reset/${token}`;
}

export async function saveTask(d: PortalData, task: Task, isNew: boolean, chosen: string[]) {
  const now = d.assignments.filter((a) => a.task_id === task.id).map((a) => a.member_id);
  await save([
    {
      op: isNew ? "set" : "update",
      path: `apps/${task.app_id}/tasks/${task.id}`,
      data: taskData(task),
    },
    ...chosen.filter((m) => !now.includes(m)).map((m) => assignment(task.app_id, task.id, m)),
    ...now
      .filter((m) => !chosen.includes(m))
      .map((m): Op => ({ op: "delete", path: `apps/${task.app_id}/assignments/${task.id}_${m}` })),
  ]);
}
export const reorderTasks = (order: Task[]) =>
  save(
    order.map((t, n) => ({
      op: "update",
      path: `apps/${t.app_id}/tasks/${t.id}`,
      data: { sort_order: n },
    })),
  );
export const deleteTask = (task: Task) =>
  save([{ op: "delete", path: `apps/${task.app_id}/tasks/${task.id}` }]);
export const adminFinish = (a: Assignment) =>
  save([
    {
      op: "update",
      path: `apps/${a.app_id}/assignments/${a.id}`,
      data: { status: "done", source: "admin", updatedAt: NOW },
    },
  ]);
export const sendBack = (a: Assignment) =>
  save([
    {
      op: "update",
      path: `apps/${a.app_id}/assignments/${a.id}`,
      data: { status: "todo", source: "admin", updatedAt: NOW },
    },
  ]);
export const updateIssue = (appId: string, id: string, status: string, reply: string) =>
  save([{ op: "update", path: `apps/${appId}/issues/${id}`, data: { status, reply } }]);

// ---------- Tester ----------

export const checkIn = (appId: string, email: string, source: "auto" | "tester") =>
  save([
    {
      op: "set",
      path: `apps/${appId}/checkins/${email}_${serverToday()}`,
      data: { email, day: serverToday(), source },
    },
  ]);
export const setTaskStatus = (
  a: Assignment,
  status: string,
  source: "tester" | "auto",
  note = a.note,
  shot = a.proof,
) =>
  save([
    {
      op: "update",
      path: `apps/${a.app_id}/assignments/${a.id}`,
      data: { status, source, note, shot, updatedAt: NOW },
    },
  ]);
export const reportIssue = (
  appId: string,
  data: {
    email: string;
    task: string;
    title: string;
    details: string;
    severity: string;
    device: string;
    shot: string;
  },
) =>
  save([
    {
      op: "set",
      path: `apps/${appId}/issues/${newId()}`,
      data: { ...data, status: "open", reply: "", createdAt: NOW },
    },
  ]);

// ---------- Pictures and builds ----------

async function shrink(file: File, size: number) {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That picture can't be read. Choose a PNG, JPEG or WebP.");
  });
  const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare the picture.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}
export const makeIcon = async (file: File) =>
  (await shrink(file, 128)).toDataURL("image/jpeg", 0.85);
/** Screenshots are made smaller first, so they send quickly on mobile data. */
export async function putImage(appId: string, file: File) {
  const canvas = await shrink(file, 1600);
  for (const quality of [0.85, 0.6, 0.35]) {
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", quality));
    if (blob && blob.size < 1_400_000)
      return (await sendBytes<{ id: string }>(`image/${appId}`, blob)).id;
  }
  throw new Error("That picture is too large. Try a smaller one.");
}

const PART = 4_000_000;
export const BUILD_LIMIT_MB = 100;
export async function putBuild(appId: string, file: File, progress: (percent: number) => void) {
  if (file.size > BUILD_LIMIT_MB * 1_000_000)
    throw new Error(`Choose an APK smaller than ${BUILD_LIMIT_MB} MB, or use an install link.`);
  const id = newId();
  const parts = Math.max(1, Math.ceil(file.size / PART));
  for (let n = 0; n < parts; n++) {
    await sendBytes(`build/${appId}/${id}/${n}`, file.slice(n * PART, (n + 1) * PART));
    progress(Math.round(((n + 1) / parts) * 100));
  }
  return { id, parts, size: file.size };
}
