// AppTester: one small Node server. It serves the site, signs people in and keeps the data.
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { follow, testerMay, tests, today, validPath, visible } from "./rules.mjs";
import { openStore } from "./store.mjs";

const scrypt = promisify(scryptCb);
const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const COOKIE = "apptester";
const SESSION_DAYS = 60;
const PART = 4_000_000;
const MAX_PARTS = 25; // 100 MB

class Fail extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- Passwords and codes ----------

const COST = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt, 32, COST)).toString("hex")}`;
}
async function samePassword(password, stored) {
  const [salt, hash] = (stored ?? `${"0".repeat(32)}:${"0".repeat(64)}`).split(":");
  const got = await scrypt(password, Buffer.from(salt, "hex"), 32, COST);
  return timingSafeEqual(got, Buffer.from(hash, "hex")) && !!stored;
}
const sha = (s) => createHash("sha256").update(s).digest("hex");
function testerCode() {
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  while (out.length < 8)
    for (const n of randomBytes(16)) if (n < 248 && out.length < 8) out += letters[n % 31];
  return out;
}

/** Counts tries in memory: simple, and enough for one small server. */
function limiter(max, minutes) {
  const seen = new Map();
  return (key, cost = 1) => {
    const now = Date.now();
    if (seen.size > 5000) for (const [k, v] of seen) if (v.until < now) seen.delete(k);
    let e = seen.get(key);
    if (!e || e.until < now) seen.set(key, (e = { count: 0, until: now + minutes * 60_000 }));
    e.count += cost;
    return e.count <= max;
  };
}

// ---------- Server ----------

export async function start({
  port,
  databaseUrl = "",
  dataFile = "apptester.db",
  adminEmail,
  adminPassword,
  secure = true,
}) {
  const ADMIN = (adminEmail ?? "").trim().toLowerCase();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(ADMIN)) throw new Error("Set ADMIN_EMAIL.");
  if (!adminPassword || adminPassword.length < 8)
    throw new Error("Set ADMIN_PASSWORD (8 characters or more).");

  const store = await openStore({ url: databaseUrl, file: dataFile });
  const docs = new Map(
    (await store.all("select path, data from docs")).map((r) => [r.path, JSON.parse(r.data)]),
  );
  const users = new Map(
    (await store.all("select email, password from users")).map((r) => [r.email, r.password]),
  );
  const sessions = new Map(
    (
      await store.all("select id, email, expires from sessions where expires > $1", [Date.now()])
    ).map((r) => [r.id, { email: r.email, expires: Number(r.expires) }]),
  );
  const resets = new Map();

  // One change at a time, so that every check sees the finished result of the one before.
  let queue = Promise.resolve();
  const inTurn = (work) => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };
  const putDoc = (p, d) => [
    "insert into docs (path, data) values ($1, $2) on conflict (path) do update set data = excluded.data",
    [p, JSON.stringify(d)],
  ];
  const putUser = (email, password) => [
    "insert into users (email, password) values ($1, $2) on conflict (email) do update set password = excluded.password",
    [email, password],
  ];

  // ---------- Live updates ----------
  const listeners = new Set();
  let timer = null;
  const changed = () => {
    timer ??= setTimeout(() => {
      timer = null;
      for (const res of listeners) res.write("data: 1\n\n");
    }, 60);
  };
  const beat = setInterval(() => {
    for (const res of listeners) res.write(": keep\n\n");
  }, 25_000);

  // ---------- Changes ----------
  async function apply(email, ops, asServer = false) {
    const admin = asServer || email === ADMIN;
    const time = new Date().toISOString();
    const next = new Map(docs);
    const touched = new Set();
    const one = (op, trusted) => {
      const old = next.get(op.path);
      if (op.op === "delete") {
        if (!trusted) throw new Fail(403, "That isn't allowed.");
        next.delete(op.path);
      } else {
        const data = Object.fromEntries(
          Object.entries(op.data).map(([k, v]) => [k, v && v.$now === true ? time : v]),
        );
        if (op.op === "update" && !old) throw new Fail(409, "That was removed. Refresh the page.");
        const doc = op.op === "update" ? { ...old, ...data } : data;
        if (!trusted && !testerMay(next, email, op, doc))
          throw new Fail(403, "That isn't allowed. Refresh the page and try again.");
        next.set(op.path, doc);
      }
      touched.add(op.path);
    };
    for (const op of ops) {
      const extra = admin ? follow(next, op) : [];
      one(op, admin);
      for (const e of extra) if (e.op === "delete" || next.has(e.path)) one(e, true);
    }
    if (!next.get(`members/${ADMIN}`)) throw new Fail(400, "The admin can't be removed.");

    const sql = [];
    const gone = [];
    for (const p of touched) {
      if (next.has(p)) sql.push(putDoc(p, next.get(p)));
      else {
        sql.push(["delete from docs where path = $1", [p]]);
        if (p.startsWith("members/")) gone.push(p.slice(8));
        if (p.includes("/images/")) sql.push(["delete from blobs where path = $1", [p]]);
        if (/^apps\/[^/]+$/.test(p)) sql.push(["delete from blobs where path like $1", [`${p}/%`]]);
      }
      // Once a new build is in place, forget the pieces of older or unfinished ones.
      const build = next.get(p)?.build_id;
      if (build && build !== docs.get(p)?.build_id)
        sql.push([
          "delete from blobs where path like $1 and path not like $2",
          [`${p}/builds/%`, `${p}/builds/${build}-%`],
        ]);
    }
    for (const e of gone)
      sql.push(
        ["delete from users where email = $1", [e]],
        ["delete from sessions where email = $1", [e]],
      );
    await store.run(sql);
    for (const p of touched) next.has(p) ? docs.set(p, next.get(p)) : docs.delete(p);
    for (const e of gone) {
      users.delete(e);
      for (const [id, s] of sessions) if (s.email === e) sessions.delete(id);
    }
    changed();
  }

  // ---------- First run ----------
  await inTurn(async () => {
    const sql = [["delete from sessions where expires < $1", [Date.now()]]];
    const ready = docs.has(`members/${ADMIN}`);
    if (!ready) {
      const doc = {
        email: ADMIN,
        name: "",
        status: "active",
        code: testerCode(),
        apps: [],
        createdAt: new Date().toISOString(),
      };
      docs.set(`members/${ADMIN}`, doc);
      sql.push(putDoc(`members/${ADMIN}`, doc));
    }
    // The admin's password is the one in the settings. Changing it there signs the admin out.
    if (!(await samePassword(adminPassword, users.get(ADMIN)))) {
      const hash = await hashPassword(adminPassword);
      users.set(ADMIN, hash);
      for (const [id, s] of sessions) if (s.email === ADMIN) sessions.delete(id);
      sql.push(putUser(ADMIN, hash), ["delete from sessions where email = $1", [ADMIN]]);
    }
    await store.run(sql);
  });

  // ---------- Requests ----------
  const loginByEmail = limiter(10, 15);
  const loginByIp = limiter(40, 15);
  const signupByIp = limiter(20, 60);
  const resetByIp = limiter(20, 60);
  const pingByIp = limiter(120, 1);

  const ipOf = (req) =>
    String(
      req.headers["cf-connecting-ip"] ??
        req.headers["x-forwarded-for"]?.split(",")[0] ??
        req.socket.remoteAddress,
    ).trim();

  async function body(req, max) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > max) throw new Fail(413, "That's too large.");
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }
  async function json(req, max = 2_000_000) {
    try {
      const v = JSON.parse((await body(req, max)).toString("utf8"));
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch (e) {
      if (e instanceof Fail) throw e;
    }
    throw new Fail(400, "The request was not understood.");
  }
  const reply = (res, status, value, headers = {}) => {
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    });
    res.end(JSON.stringify(value));
  };
  const cookie = (value, age) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;
  const tokenOf = (req) =>
    new RegExp(`(?:^|; )${COOKIE}=([\\w-]{43})`).exec(req.headers.cookie ?? "")?.[1];
  function who(req) {
    const token = tokenOf(req);
    const s = token && sessions.get(sha(token));
    return s && s.expires > Date.now() ? s.email : null;
  }
  async function signIn(res, email) {
    const token = randomBytes(32).toString("base64url");
    const expires = Date.now() + SESSION_DAYS * 86_400_000;
    await store.run([
      [
        "insert into sessions (id, email, expires) values ($1, $2, $3)",
        [sha(token), email, expires],
      ],
    ]);
    sessions.set(sha(token), { email, expires });
    reply(res, 200, { ok: true }, { "set-cookie": cookie(token, SESSION_DAYS * 86_400) });
  }
  async function signOutAll(email) {
    await store.run([["delete from sessions where email = $1", [email]]]);
    for (const [id, s] of sessions) if (s.email === email) sessions.delete(id);
  }
  const needUser = (email) => {
    if (!email) throw new Fail(401, "Sign in again.");
    return email;
  };
  const needAdmin = (email) => {
    if (needUser(email) !== ADMIN) throw new Fail(403, "Only the developer can do that.");
  };
  const readEmail = (v) => {
    const email = typeof v === "string" ? v.trim().toLowerCase() : "";
    if (email.length > 254 || !/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email))
      throw new Fail(400, "Check the email address.");
    return email;
  };
  const readPassword = (v) => {
    if (typeof v !== "string" || v.length < 8)
      throw new Fail(400, "Use a password with 8 characters or more.");
    if (v.length > 200) throw new Fail(400, "That password is too long.");
    return v;
  };

  const routes = {
    "GET /api/state": (req, res) => {
      const email = who(req);
      if (!email) return reply(res, 200, { user: null, today: today() });
      const admin = email === ADMIN;
      const member = docs.get(`members/${email}`);
      reply(res, 200, {
        user: { email, admin },
        today: today(),
        member: member ? { id: email, data: member } : null,
        rows: visible(docs, email, admin),
      });
    },
    "GET /api/events": (req, res) => {
      needUser(who(req));
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      });
      res.write("retry: 4000\n\n");
      listeners.add(res);
      req.on("close", () => listeners.delete(res));
    },
    "POST /api/signup": async (req, res) => {
      const b = await json(req, 5000);
      const email = readEmail(b.email);
      const password = readPassword(b.password);
      const name = typeof b.name === "string" ? b.name.trim().slice(0, 100) : "";
      if (!name) throw new Fail(400, "Write your name.");
      if (!signupByIp(ipOf(req))) throw new Fail(429, "Too many sign-ups. Try again in an hour.");
      const hash = await hashPassword(password);
      await inTurn(async () => {
        if (users.has(email) || docs.has(`members/${email}`))
          throw new Fail(409, "This email already has an account. Sign in instead.");
        const waiting = [...docs].filter(
          ([p, d]) => p.startsWith("members/") && d.status === "pending",
        ).length;
        if (waiting >= 200) throw new Fail(429, "Sign-up is closed for now. Ask the developer.");
        const doc = {
          email,
          name,
          status: "pending",
          code: testerCode(),
          apps: [],
          createdAt: new Date().toISOString(),
        };
        await store.run([putUser(email, hash), putDoc(`members/${email}`, doc)]);
        users.set(email, hash);
        docs.set(`members/${email}`, doc);
        changed();
      });
      await signIn(res, email);
    },
    "POST /api/login": async (req, res) => {
      const b = await json(req, 5000);
      const email = readEmail(b.email);
      if (!loginByIp(ipOf(req)) || !loginByEmail(email))
        throw new Fail(429, "Too many tries. Wait 15 minutes, then try again.");
      const password = typeof b.password === "string" ? b.password.slice(0, 200) : "";
      if (!(await samePassword(password, users.get(email))))
        throw new Fail(401, "The email or password is wrong.");
      loginByEmail(email, -10);
      await signIn(res, email);
    },
    "POST /api/logout": async (req, res) => {
      const token = tokenOf(req);
      if (token) {
        await store.run([["delete from sessions where id = $1", [sha(token)]]]);
        sessions.delete(sha(token));
      }
      reply(res, 200, { ok: true }, { "set-cookie": cookie("", 0) });
    },
    "POST /api/password": async (req, res) => {
      const email = needUser(who(req));
      if (email === ADMIN)
        throw new Fail(
          400,
          "Your password is ADMIN_PASSWORD in the hosting settings. Change it there.",
        );
      const b = await json(req, 5000);
      const password = readPassword(b.password);
      if (!loginByEmail(email)) throw new Fail(429, "Too many tries. Wait 15 minutes.");
      if (!(await samePassword(String(b.current ?? "").slice(0, 200), users.get(email))))
        throw new Fail(400, "Your current password is wrong.");
      const hash = await hashPassword(password);
      await store.run([putUser(email, hash)]);
      users.set(email, hash);
      await signOutAll(email);
      await signIn(res, email);
    },
    // There is no mail server, so the admin passes the reset link on personally.
    "POST /api/reset-link": async (req, res) => {
      needAdmin(who(req));
      const email = readEmail((await json(req, 5000)).email);
      if (!users.has(email) || email === ADMIN) throw new Fail(404, "No such tester.");
      const token = randomBytes(24).toString("base64url");
      for (const [k, v] of resets) if (v.email === email || v.until < Date.now()) resets.delete(k);
      resets.set(sha(token), { email, until: Date.now() + 86_400_000 });
      reply(res, 200, { token });
    },
    "POST /api/reset": async (req, res) => {
      if (!resetByIp(ipOf(req))) throw new Fail(429, "Too many tries. Try again in an hour.");
      const b = await json(req, 5000);
      const password = readPassword(b.password);
      const key = sha(String(b.token ?? ""));
      const r = resets.get(key);
      if (!r || r.until < Date.now() || !users.has(r.email))
        throw new Fail(400, "This link is used or too old. Ask the developer for a new one.");
      resets.delete(key);
      const hash = await hashPassword(password);
      await store.run([putUser(r.email, hash)]);
      users.set(r.email, hash);
      await signOutAll(r.email);
      await signIn(res, r.email);
    },
    "POST /api/commit": async (req, res) => {
      const email = needUser(who(req));
      const { ops } = await json(req);
      const good =
        Array.isArray(ops) &&
        ops.length > 0 &&
        ops.length <= (email === ADMIN ? 5000 : 10) &&
        ops.every(
          (o) =>
            o &&
            ["set", "update", "delete"].includes(o.op) &&
            validPath(o.path) &&
            (o.op === "delete" || (o.data && typeof o.data === "object" && !Array.isArray(o.data))),
        );
      if (!good) throw new Fail(400, "The request was not understood.");
      await inTurn(() => apply(email, ops));
      reply(res, 200, { ok: true });
    },
    "POST /api/ping": async (req, res) => {
      const open = { "access-control-allow-origin": "*" };
      const no = (status) => reply(res, status, { ok: false }, open);
      if (!pingByIp(ipOf(req))) return no(429);
      let b;
      try {
        b = await json(req, 2000);
      } catch {
        return no(400);
      }
      const code = String(b.code ?? "")
        .trim()
        .toUpperCase();
      const event = String(b.event ?? "");
      const app = /^[0-9a-f]{40}$/.test(b.key) ? docs.get(`keys/${b.key}`)?.app : undefined;
      if (!app || !/^[A-Z2-9]{8}$/.test(code) || docs.get(`apps/${app}`)?.status !== "active")
        return no(401);
      const email = [...docs].find(([p, d]) => p.startsWith("members/") && d.code === code)?.[1]
        .email;
      if (!email || !tests(docs, email, app)) return no(401);
      const known =
        event === "open" ||
        [...docs].some(
          ([p, d]) =>
            p.startsWith(`apps/${app}/tasks/`) && d.kind === "event" && d.event_key === event,
        );
      if (!known) return no(400);
      const p = `apps/${app}/pings/${code}_${today()}_${event}`;
      if (!docs.has(p))
        await inTurn(() =>
          apply(ADMIN, [{ op: "set", path: p, data: { code, day: today(), event } }], true),
        );
      reply(res, 200, { ok: true }, open);
    },
  };

  // Pictures and builds are sent as plain bytes.
  async function files(req, res, url) {
    const [, , kind, app, id, n] = url.pathname.split("/");
    if (!/^[a-z0-9]{6,40}$/.test(app ?? "")) throw new Fail(404, "Not found.");
    const email = needUser(who(req));
    const admin = email === ADMIN;
    if (kind === "image" && req.method === "POST") {
      if (!tests(docs, email, app) || docs.get(`apps/${app}`)?.status !== "active")
        throw new Fail(403, "That isn't allowed.");
      const data = await body(req, 1_500_000);
      if (data.subarray(0, 3).toString("hex") !== "ffd8ff") throw new Fail(400, "Send a picture.");
      const image = randomBytes(10).toString("hex");
      const p = `apps/${app}/images/${image}`;
      await inTurn(async () => {
        const count = [...docs].filter(
          ([k, d]) => k.startsWith(`apps/${app}/images/`) && d.email === email,
        ).length;
        if (count >= 100)
          throw new Fail(429, "You've sent the most pictures allowed for this app.");
        await store.run([
          ["insert into blobs (path, data) values ($1, $2)", [p, data]],
          putDoc(p, { email }),
        ]);
        docs.set(p, { email });
      });
      return reply(res, 200, { id: image });
    }
    if (kind === "image" && req.method === "GET") {
      const p = `apps/${app}/images/${id}`;
      const d = docs.get(p);
      if (!d || !(admin || (d.email === email && tests(docs, email, app))))
        throw new Fail(404, "Not found.");
      const [row] = await store.all("select data from blobs where path = $1", [p]);
      if (!row) throw new Fail(404, "Not found.");
      res.writeHead(200, {
        "content-type": "image/jpeg",
        "cache-control": "private, max-age=86400",
      });
      return res.end(Buffer.from(row.data));
    }
    if (kind === "build" && req.method === "POST") {
      needAdmin(email);
      if (!/^[a-z0-9]{6,40}$/.test(id ?? "") || !/^\d{1,2}$/.test(n ?? "") || +n >= MAX_PARTS)
        throw new Fail(400, "The request was not understood.");
      await store.run([
        [
          "insert into blobs (path, data) values ($1, $2) on conflict (path) do update set data = excluded.data",
          [`apps/${app}/builds/${id}-${+n}`, await body(req, PART)],
        ],
      ]);
      return reply(res, 200, { ok: true });
    }
    if (kind === "build" && req.method === "GET") {
      const a = docs.get(`apps/${app}`);
      if (!a?.build_id || !(admin || tests(docs, email, app))) throw new Fail(404, "Not found.");
      const clean = (s) =>
        String(s ?? "")
          .replace(/[^\w.-]+/g, "-")
          .replace(/^-+|-+$/g, "");
      const name = [clean(a.name) || "app", clean(a.version)].filter(Boolean).join("-");
      res.writeHead(200, {
        "content-type": "application/vnd.android.package-archive",
        "content-length": a.build_size,
        "content-disposition": `attachment; filename="${name}.apk"`,
        "cache-control": "no-store",
      });
      for (let i = 0; i < a.build_parts; i++) {
        const [row] = await store.all("select data from blobs where path = $1", [
          `apps/${app}/builds/${a.build_id}-${i}`,
        ]);
        if (!row || res.destroyed) return res.destroy();
        if (!res.write(Buffer.from(row.data)))
          await new Promise((ok) => {
            res.once("drain", ok);
            res.once("close", ok);
          });
      }
      return res.end();
    }
    throw new Fail(404, "Not found.");
  }

  const TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
  };
  async function page(req, res, url) {
    if (req.method !== "GET" && req.method !== "HEAD") throw new Fail(405, "Not allowed.");
    let file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)));
    if (!file.startsWith(DIST)) throw new Fail(404, "Not found.");
    let info = await stat(file).catch(() => null);
    if (!info?.isFile()) {
      if (path.extname(url.pathname)) throw new Fail(404, "Not found.");
      file = path.join(DIST, "index.html");
      info = await stat(file);
    }
    res.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "content-length": info.size,
      "cache-control": url.pathname.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    });
    if (req.method === "HEAD") return res.end();
    createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-robots-tag", "noindex, nofollow");
    res.setHeader(
      "content-security-policy",
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
    if (secure) res.setHeader("strict-transport-security", "max-age=31536000");
    try {
      const url = new URL(req.url, "http://x");
      if (url.pathname === "/healthz") return reply(res, 200, { ok: true });
      if (!url.pathname.startsWith("/api/")) return await page(req, res, url);
      if (url.pathname === "/api/ping" && req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "POST",
          "access-control-allow-headers": "content-type",
        });
        return res.end();
      }
      // Other websites can't send this header without permission, so they can't act as a visitor.
      if (
        req.method === "POST" &&
        url.pathname !== "/api/ping" &&
        req.headers["x-apptester"] !== "1"
      )
        throw new Fail(403, "That isn't allowed.");
      if (/^\/api\/(image|build)\//.test(url.pathname)) return await files(req, res, url);
      const route = routes[`${req.method} ${url.pathname}`];
      if (!route) throw new Fail(404, "Not found.");
      await route(req, res);
    } catch (e) {
      if (!(e instanceof Fail)) console.error(req.method, req.url?.split("?")[0], e);
      if (res.headersSent) return res.destroy();
      reply(res, e instanceof Fail ? e.status : 500, {
        error: e instanceof Fail ? e.message : "Something went wrong. Please try again.",
      });
    }
  });
  await new Promise((ok) => server.listen(port, ok));
  console.log(`AppTester is running on port ${server.address().port} (${store.kind})`);
  return {
    port: server.address().port,
    async stop() {
      clearInterval(beat);
      for (const res of listeners) res.end();
      server.closeAllConnections();
      await new Promise((ok) => server.close(ok));
      await queue;
      await store.close();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // A free Render server forgets its own files, so a local database would lose everything.
  if (process.env.RENDER && !process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  const running = await start({
    port: Number(process.env.PORT ?? 3000),
    databaseUrl: process.env.DATABASE_URL,
    dataFile: process.env.DATA_FILE,
    adminEmail: process.env.ADMIN_EMAIL,
    adminPassword: process.env.ADMIN_PASSWORD,
    secure: process.env.INSECURE !== "1",
  });
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => void running.stop().then(() => process.exit(0)));
}
