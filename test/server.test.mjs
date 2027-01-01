import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { start } from "../server/index.mjs";
import { today } from "../server/rules.mjs";

const ADMIN = "boss@example.com";
const databaseUrl = process.env.TEST_DATABASE_URL ?? "";
const options = {
  port: 0,
  databaseUrl,
  dataFile: path.join(mkdtempSync(path.join(tmpdir(), "at-")), "t.db"),
  adminEmail: ADMIN,
  adminPassword: "admin-pass-1",
  secure: false,
};
let base;
let ip = 1;
function client() {
  let cookie = "";
  const from = `10.0.0.${ip++}`;
  const go = async (method, url, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        "x-apptester": "1",
        "x-forwarded-for": from,
        "content-type": raw ? "application/octet-stream" : "application/json",
        cookie,
        ...headers,
      },
      ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const bytes = Buffer.from(await res.arrayBuffer());
    let data = bytes;
    try {
      data = JSON.parse(bytes.toString());
    } catch {}
    return { status: res.status, data, headers: res.headers };
  };
  return {
    get: (u) => go("GET", u),
    post: (u, b, h) => go("POST", u, b, h),
    commit: (...ops) => go("POST", "/api/commit", { ops }),
    state: async () => (await go("GET", "/api/state")).data,
  };
}
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const NOW = { $now: true };
const KEY = "a".repeat(40);
const A = "apps/appone1";

test("AppTester server", async (t) => {
  let server = await start(options);
  base = `http://127.0.0.1:${server.port}`;
  const admin = client();
  const rafi = client();
  const nadia = client();
  const anon = client();
  let code;

  await t.test("signup needs approval, and bad input is refused", async () => {
    assert.equal((await rafi.post("/api/signup", { name: "R", email: "rafi@x.com", password: "short" })).status, 400);
    assert.equal((await rafi.post("/api/signup", { name: "R", email: "nope", password: "rafi-pass-1" })).status, 400);
    assert.equal((await rafi.post("/api/signup", { name: "Rafi", email: " Rafi@X.com ", password: "rafi-pass-1" })).status, 200);
    assert.equal((await nadia.post("/api/signup", { name: "Nadia", email: "nadia@x.com", password: "nadia-pass-1" })).status, 200);
    assert.equal((await anon.post("/api/signup", { name: "X", email: "rafi@x.com", password: "other-pass-1" })).status, 409);
    assert.equal((await anon.post("/api/signup", { name: "X", email: ADMIN, password: "other-pass-1" })).status, 409);
    const s = await rafi.state();
    assert.equal(s.member.data.status, "pending");
    assert.deepEqual(s.rows, {});
    assert.equal(s.user.admin, false);
  });

  await t.test("login", async () => {
    assert.equal((await anon.post("/api/login", { email: ADMIN, password: "wrong-pass" })).status, 401);
    assert.equal((await anon.post("/api/login", { email: "ghost@x.com", password: "wrong-pass" })).status, 401);
    const r = await admin.post("/api/login", { email: ADMIN, password: "admin-pass-1" });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
    assert.equal((await admin.state()).user.admin, true);
    assert.equal((await client().state()).user, null);
  });

  await t.test("the admin sets up an app", async () => {
    const task = (id, kind, more = {}) => ({
      op: "set",
      path: `${A}/tasks/${id}`,
      data: { title: id, kind, needs_proof: false, event_key: "", sort_order: 0, ...more },
    });
    const give = (id, email) => ({
      op: "set",
      path: `${A}/assignments/${id}_${email}`,
      data: { task: id, email, status: "todo", source: "", note: "", shot: "", updatedAt: NOW },
    });
    const r = await admin.commit(
      { op: "set", path: A, data: { name: "One", status: "active", createdAt: NOW } },
      { op: "set", path: "apps/apptwo2", data: { name: "Secret", status: "active", createdAt: NOW } },
      { op: "set", path: `keys/${KEY}`, data: { app: "appone1" } },
      task("manual1", "manual"),
      task("proof01", "manual", { needs_proof: true }),
      task("linkone", "link"),
      task("daily01", "daily"),
      task("event01", "event", { event_key: "scan_done" }),
      task("notmine", "manual"),
      ...["rafi@x.com", "nadia@x.com"].flatMap((e) => [
        { op: "update", path: `members/${e}`, data: { status: "active", apps: ["appone1"] } },
        { op: "set", path: `${A}/testers/${e}`, data: { email: e, joinedOn: today() } },
        ...["manual1", "proof01", "linkone", "daily01", "event01"].map((x) => give(x, e)),
      ]),
    );
    assert.equal(r.status, 200, JSON.stringify(r.data));
  });

  await t.test("a tester sees only their own things", async () => {
    const s = await rafi.state();
    code = s.member.data.code;
    assert.match(code, /^[A-Z2-9]{8}$/);
    const all = JSON.stringify(s);
    for (const secret of ["nadia", "Secret", KEY, "notmine", ADMIN]) assert.ok(!all.includes(secret), secret);
    assert.equal(s.rows["appone1/tasks"].length, 5);
  });

  const mine = (id) => `${A}/assignments/${id}_rafi@x.com`;
  const tick = (id, data) => rafi.commit({ op: "update", path: mine(id), data: { updatedAt: NOW, ...data } });

  await t.test("a tester can't cheat or reach other people", async () => {
    const bad = [
      [{ op: "update", path: "members/rafi@x.com", data: { status: "active", apps: ["apptwo2"] } }],
      [{ op: "update", path: `members/${ADMIN}`, data: { name: "x" } }],
      [{ op: "update", path: A, data: { name: "hacked" } }],
      [{ op: "delete", path: A }],
      [{ op: "set", path: `${A}/testers/rafi@x.com`, data: {} }],
      [{ op: "update", path: `${A}/assignments/manual1_nadia@x.com`, data: { status: "done", source: "tester" } }],
      [{ op: "update", path: mine("daily01"), data: { status: "done", source: "tester" } }],
      [{ op: "update", path: mine("event01"), data: { status: "done", source: "app" } }],
      [{ op: "update", path: mine("manual1"), data: { status: "done", source: "admin" } }],
      [{ op: "update", path: mine("manual1"), data: { status: "done", source: "tester", task: "linkone" } }],
      [{ op: "update", path: mine("manual1"), data: { status: "blocked", source: "tester", note: " " } }],
      [{ op: "update", path: mine("proof01"), data: { status: "done", source: "tester" } }],
      [{ op: "update", path: mine("proof01"), data: { status: "done", source: "tester", shot: "abcdef123" } }],
      [{ op: "set", path: `${A}/checkins/rafi@x.com_2020-01-01`, data: { email: "rafi@x.com", day: "2020-01-01", source: "auto" } }],
      [{ op: "set", path: `${A}/checkins/rafi@x.com_${today()}`, data: { email: "rafi@x.com", day: today(), source: "app" } }],
      [{ op: "set", path: `${A}/checkins/nadia@x.com_${today()}`, data: { email: "nadia@x.com", day: today(), source: "auto" } }],
      [{ op: "set", path: `${A}/pings/${code}_${today()}_open`, data: { code, day: today(), event: "open" } }],
    ];
    for (const ops of bad) assert.equal((await rafi.commit(...ops)).status, 403, JSON.stringify(ops));
    assert.equal((await rafi.commit({ op: "set", path: "../x", data: {} })).status, 400);
    assert.equal((await anon.commit({ op: "delete", path: A })).status, 401);
    assert.equal((await rafi.post("/api/reset-link", { email: "nadia@x.com" })).status, 403);
    assert.equal((await rafi.post(`/api/build/appone1/build01/0`, jpeg)).status, 403);
    // A good change next to a bad one: neither may be saved.
    assert.equal(
      (await rafi.commit({ op: "update", path: mine("linkone"), data: { status: "done", source: "auto" } }, { op: "delete", path: A })).status,
      403,
    );
    const a = (await rafi.state()).rows["appone1/assignments"].find((x) => x.data.task === "linkone");
    assert.equal(a.data.status, "todo");
  });

  await t.test("another website can't act as the visitor", async () => {
    const r = await admin.post("/api/commit", { ops: [{ op: "delete", path: A }] }, { "x-apptester": "" });
    assert.equal(r.status, 403);
    assert.equal((await admin.get("/api/state")).headers.get("access-control-allow-origin"), null);
  });

  await t.test("the normal work of a tester", async () => {
    assert.equal((await tick("manual1", { status: "done", source: "tester", note: "ok" })).status, 200);
    assert.equal((await tick("linkone", { status: "done", source: "auto" })).status, 200);
    assert.equal((await rafi.post("/api/image/appone1", new Uint8Array([1, 2, 3, 4]))).status, 400);
    const { id } = (await rafi.post("/api/image/appone1", jpeg)).data;
    assert.equal((await tick("proof01", { status: "done", source: "tester", shot: id })).status, 200);
    assert.deepEqual([...(await rafi.get(`/api/image/appone1/${id}`)).data], [...jpeg]);
    assert.equal((await nadia.get(`/api/image/appone1/${id}`)).status, 404);
    assert.equal((await anon.get(`/api/image/appone1/${id}`)).status, 401);
    assert.equal((await admin.get(`/api/image/appone1/${id}`)).status, 200);
    const day = { op: "set", path: `${A}/checkins/rafi@x.com_${today()}`, data: { email: "rafi@x.com", day: today(), source: "auto" } };
    assert.equal((await rafi.commit(day)).status, 200);
    assert.equal((await rafi.commit(day)).status, 403);
    const issue = { email: "rafi@x.com", task: "", title: "Bug", details: "It broke", severity: "low", device: "", shot: "", status: "open", reply: "", createdAt: NOW };
    assert.equal((await rafi.commit({ op: "set", path: `${A}/issues/issue001`, data: issue })).status, 200);
    assert.equal((await rafi.commit({ op: "set", path: `${A}/issues/issue002`, data: { ...issue, email: "nadia@x.com" } })).status, 403);
  });

  await t.test("the auto check", async () => {
    const ping = (b) => anon.post("/api/ping", b, { "x-apptester": "" });
    assert.equal((await ping({ key: KEY, code: code.toLowerCase(), event: "open" })).status, 200);
    assert.equal((await ping({ key: KEY, code, event: "open" })).status, 200);
    assert.equal((await ping({ key: KEY, code, event: "scan_done" })).status, 200);
    assert.equal((await ping({ key: KEY, code, event: "junk" })).status, 400);
    assert.equal((await ping({ key: "b".repeat(40), code, event: "open" })).status, 401);
    assert.equal((await ping({ key: KEY, code: "AAAAAAAA", event: "open" })).status, 401);
    assert.equal((await rafi.state()).rows["appone1/pings"].length, 2);
    // Sending the event task back forgets the event.
    await admin.commit({ op: "update", path: mine("event01"), data: { status: "todo", source: "admin" } });
    assert.equal((await rafi.state()).rows["appone1/pings"].length, 1);
  });

  await t.test("builds", async () => {
    const one = new Uint8Array(4_000_000).fill(7);
    const two = new Uint8Array(123).fill(9);
    assert.equal((await admin.post("/api/build/appone1/build01/0", one)).status, 200);
    assert.equal((await admin.post("/api/build/appone1/build01/1", two)).status, 200);
    await admin.commit({ op: "update", path: A, data: { build_id: "build01", build_parts: 2, build_size: 4_000_123, version: "1.0" } });
    const r = await rafi.get("/api/build/appone1");
    assert.equal(r.data.length, 4_000_123);
    assert.equal(r.data.at(-1), 9);
    assert.match(r.headers.get("content-disposition"), /One-1\.0\.apk/);
    assert.equal((await anon.get("/api/build/appone1")).status, 401);
  });

  await t.test("passwords", async () => {
    assert.equal((await rafi.post("/api/password", { current: "nope", password: "rafi-pass-2" })).status, 400);
    assert.equal((await rafi.post("/api/password", { current: "rafi-pass-1", password: "rafi-pass-2" })).status, 200);
    assert.equal((await rafi.state()).user.email, "rafi@x.com");
    const { token } = (await admin.post("/api/reset-link", { email: "rafi@x.com" })).data;
    const phone = client();
    assert.equal((await phone.post("/api/reset", { token: "x", password: "rafi-pass-3" })).status, 400);
    assert.equal((await phone.post("/api/reset", { token, password: "rafi-pass-3" })).status, 200);
    assert.equal((await phone.post("/api/reset", { token, password: "rafi-pass-4" })).status, 400);
    assert.equal((await rafi.state()).user, null, "old logins end after a reset");
    assert.equal((await rafi.post("/api/login", { email: "rafi@x.com", password: "rafi-pass-2" })).status, 401);
    assert.equal((await rafi.post("/api/login", { email: "rafi@x.com", password: "rafi-pass-3" })).status, 200);
    const thief = client();
    let last;
    for (let i = 0; i < 12; i++) last = await thief.post("/api/login", { email: "nadia@x.com", password: `guess-${i}` });
    assert.equal(last.status, 429);
  });

  await t.test("everything is still there after a restart", async () => {
    const sorted = (s) => {
      for (const list of Object.values(s.rows)) list.sort((a, b) => (a.id < b.id ? -1 : 1));
      return s;
    };
    const before = sorted(await admin.state());
    await server.stop();
    server = await start(options);
    base = `http://127.0.0.1:${server.port}`;
    assert.deepEqual(sorted(await admin.state()), before);
    assert.equal((await rafi.state()).user.email, "rafi@x.com");
  });

  await t.test("pausing and removing", async () => {
    await admin.commit({ op: "update", path: "members/rafi@x.com", data: { status: "paused" } });
    assert.deepEqual((await rafi.state()).rows, {});
    assert.equal((await tick("manual1", { status: "todo", source: "tester" })).status, 403);
    assert.equal((await rafi.get("/api/build/appone1")).status, 404);
    await admin.commit({ op: "delete", path: "members/rafi@x.com" });
    assert.equal((await rafi.state()).user, null);
    assert.ok(!JSON.stringify((await admin.state()).rows).includes("rafi"));
    assert.equal((await admin.commit({ op: "delete", path: `members/${ADMIN}` })).status, 400);
    await admin.commit({ op: "delete", path: A });
    const rows = (await admin.state()).rows;
    assert.equal(rows.keys.length, 0);
    assert.deepEqual(rows.members.find((m) => m.id === "nadia@x.com").data.apps, []);
  });

  await t.test("the site's files", async () => {
    assert.equal((await anon.get("/healthz")).status, 200);
    assert.equal((await anon.get("/..%2fpackage.json")).status, 404);
    assert.equal((await anon.get("/%2e%2e/server/index.mjs")).status, 404);
  });
  await server.stop();
});
