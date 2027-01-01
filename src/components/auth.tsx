import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, Eye, EyeOff } from "lucide-react";
import {
  changePassword,
  logIn,
  logOut,
  refresh,
  resetPassword,
  signUp,
  useServer,
  type Data,
  type Row,
} from "@/lib/backend";
import {
  daysDone,
  displayName,
  type App,
  type Assignment,
  type Issue,
  type Member,
  type PortalData,
  type Task,
} from "@/lib/portal";
import { Btn, Field, Modal, useAction } from "./portal-ui";

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown, fallback: number) => (typeof v === "number" ? v : fallback);

function toMember(row: Row, admin: string): Member {
  const d = row.data;
  return {
    id: row.id,
    email: row.id,
    name: str(d["name"]),
    role: row.id === admin ? "admin" : "tester",
    status: d["status"] === "pending" ? "pending" : d["status"] === "active" ? "active" : "paused",
    tester_code: str(d["code"]),
    joined_at: str(d["createdAt"]) || null,
    apps: Array.isArray(d["apps"]) ? d["apps"].filter((x) => typeof x === "string") : [],
  };
}
function toApp(id: string, d: Data): App {
  return {
    id,
    name: str(d["name"]),
    package_name: str(d["package_name"]),
    platform: str(d["platform"]) || "android",
    description: str(d["description"]),
    icon: str(d["icon"]),
    optin_url: str(d["optin_url"]),
    install_url: str(d["install_url"]),
    version: str(d["version"]),
    whats_new: str(d["whats_new"]),
    status: str(d["status"]) || "active",
    target_days: num(d["target_days"], 14),
    target_testers: num(d["target_testers"], 12),
    build_id: str(d["build_id"]),
    build_parts: num(d["build_parts"], 0),
    build_size: num(d["build_size"], 0),
    created_at: str(d["createdAt"]),
  };
}

// ---------- Who is here, and what they may see ----------

interface AuthState {
  user: { email: string } | null;
  member: Member | null;
  loading: boolean;
  failed: boolean;
}
const Auth = createContext<AuthState>({ user: null, member: null, loading: true, failed: false });
export const useAuth = () => useContext(Auth);
const Portal = createContext<PortalData | null>(null);
export function usePortal() {
  const d = useContext(Portal);
  if (!d) throw new Error("The portal is not ready.");
  return d;
}
const NOTHING: Record<string, Row[]> = {};

export function AuthProvider({ children }: { children: ReactNode }) {
  const { session, failed } = useServer();
  const admin = session?.user?.admin === true;
  const email = session?.user?.email ?? "";
  const row = session?.member;
  const member = useMemo(
    () => (row ? toMember(row, admin ? email : "") : null),
    [row, admin, email],
  );
  const live = session?.rows ?? NOTHING;
  const today = session?.today ?? "";
  const auth = useMemo<AuthState>(
    () => ({ user: email ? { email } : null, member, loading: !session, failed }),
    [email, member, session, failed],
  );

  const data = useMemo<PortalData | null>(() => {
    if (!member) return null;
    const list = (admin ? live["apps"]?.map((a) => a.id) : member.apps) ?? [];
    const rows = <T,>(part: string, make: (row: Row, app: string) => T) =>
      list.flatMap((id) => (live[`${id}/${part}`] ?? []).map((row) => make(row, id)));

    const members = admin
      ? (live["members"] ?? [])
          .map((r) => toMember(r, email))
          .sort((a, b) => displayName(a).localeCompare(displayName(b)))
      : [member];
    const apps = (
      admin
        ? (live["apps"] ?? []).map((r) => toApp(r.id, r.data))
        : rows("app", (r) => toApp(r.id, r.data))
    ).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const tasks = rows("tasks", (r, app_id): Task => ({
      id: r.id,
      app_id,
      title: str(r.data["title"]),
      instructions: str(r.data["instructions"]),
      kind: (str(r.data["kind"]) || "manual") as Task["kind"],
      link_target: str(r.data["link_target"]),
      custom_url: str(r.data["custom_url"]),
      event_key: str(r.data["event_key"]),
      needs_proof: r.data["needs_proof"] === true,
      sort_order: num(r.data["sort_order"], 0),
    })).sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
    const app_testers = rows("testers", (r, app_id) => ({
      app_id,
      member_id: r.id,
      joined_on: str(r.data["joinedOn"]),
    })).sort((a, b) => a.joined_on.localeCompare(b.joined_on));

    const byCode = new Map(members.map((m) => [m.tester_code, m.id]));
    const pings = rows("pings", (r, app_id) => ({
      app_id,
      member_id: byCode.get(str(r.data["code"])) ?? "",
      day: str(r.data["day"]),
      event: str(r.data["event"]),
    })).filter((p) => p.member_id);
    // A launch reported by the app is stronger than a tap, so it wins for that day.
    const seen = new Map<string, PortalData["checkins"][number]>();
    for (const c of rows("checkins", (r, app_id) => ({
      app_id,
      member_id: str(r.data["email"]),
      day: str(r.data["day"]),
      source: str(r.data["source"]),
    })))
      seen.set(`${c.app_id}|${c.member_id}|${c.day}`, c);
    for (const p of pings)
      if (p.event === "open")
        seen.set(`${p.app_id}|${p.member_id}|${p.day}`, {
          app_id: p.app_id,
          member_id: p.member_id,
          day: p.day,
          source: "app",
        });
    const checkins = [...seen.values()];

    // Daily and event tasks are never ticked by hand: they follow the recorded days and events.
    const assignments = rows("assignments", (r, app_id): Assignment => {
      const a: Assignment = {
        id: r.id,
        app_id,
        task_id: str(r.data["task"]),
        member_id: str(r.data["email"]),
        status: (str(r.data["status"]) || "todo") as Assignment["status"],
        done_source: str(r.data["source"]) || null,
        note: str(r.data["note"]),
        proof: str(r.data["shot"]),
        updated_at: str(r.data["updatedAt"]),
      };
      const task = tasks.find((t) => t.id === a.task_id);
      const target = apps.find((x) => x.id === app_id)?.target_days ?? 14;
      if (
        task?.kind === "daily" &&
        daysDone({ app_testers, checkins }, app_id, a.member_id) >= target
      )
        return { ...a, status: "done", done_source: "auto" };
      if (
        task?.kind === "event" &&
        pings.some(
          (p) => p.app_id === app_id && p.member_id === a.member_id && p.event === task.event_key,
        )
      )
        return { ...a, status: "done", done_source: "app" };
      return a;
    });
    const issues = rows("issues", (r, app_id): Issue => ({
      id: r.id,
      app_id,
      member_id: str(r.data["email"]),
      task_id: str(r.data["task"]),
      title: str(r.data["title"]),
      details: str(r.data["details"]),
      severity: str(r.data["severity"]),
      device: str(r.data["device"]),
      shot: str(r.data["shot"]),
      status: str(r.data["status"]),
      admin_reply: str(r.data["reply"]),
      created_at: str(r.data["createdAt"]),
    })).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const keys = admin
      ? (live["keys"] ?? []).map((r) => ({ app_id: str(r.data["app"]), api_key: r.id }))
      : [];
    return { today, members, apps, tasks, app_testers, assignments, checkins, issues, keys };
  }, [live, member, admin, today, email]);

  return (
    <Auth.Provider value={auth}>
      <Portal.Provider value={data}>{children}</Portal.Provider>
    </Auth.Provider>
  );
}

// ---------- Frame ----------

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark">
        <Check size={15} strokeWidth={3} />
      </span>
      AppTester
    </span>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  fresh = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  fresh?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="password">
      <Field label={label} {...(fresh ? { hint: "8 characters or more." } : {})}>
        <input
          type={show ? "text" : "password"}
          required
          {...(fresh ? { minLength: 8 } : {})}
          maxLength={200}
          autoComplete={fresh ? "new-password" : "current-password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </Field>
      <button
        type="button"
        className="icon-btn"
        aria-label={show ? "Hide password" : "Show password"}
        onClick={() => setShow(!show)}
      >
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}

function SignIn() {
  const [mode, setMode] = useState<"login" | "signup" | "forgot">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const a = useAction();
  const go = (next: typeof mode) => {
    setMode(next);
    setPassword("");
  };
  if (mode === "forgot")
    return (
      <main className="signin">
        <div className="signin-panel">
          <Brand />
          <h1>Forgot your password?</h1>
          <p>
            Ask the developer for a reset link. Open the link and choose a new password. Each link
            works once.
          </p>
          <Btn variant="outline" onClick={() => go("login")}>
            Back to log in
          </Btn>
        </div>
      </main>
    );
  const signup = mode === "signup";
  return (
    <main className="signin">
      <div className="signin-panel">
        <Brand />
        <h1>{signup ? "Create your account" : "Log in"}</h1>
        <p>
          {signup ? "The developer approves each new tester." : "See your apps and today's tasks."}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void a.run(
              () => (signup ? signUp(name, email, password) : logIn(email, password)),
              null,
            );
          }}
        >
          {signup && (
            <Field label="Your name">
              <input
                required
                maxLength={100}
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
          )}
          <Field
            label="Email"
            {...(signup ? { hint: "Use the Gmail you have on Google Play." } : {})}
          >
            <input
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <PasswordField label="Password" value={password} onChange={setPassword} fresh={signup} />
          <Btn type="submit" disabled={a.busy}>
            {a.busy ? "Please wait…" : signup ? "Sign up" : "Log in"}
          </Btn>
        </form>
        <div className="signin-footer">
          {signup ? (
            <Btn variant="link" onClick={() => go("login")}>
              I already have an account
            </Btn>
          ) : (
            <>
              <Btn variant="link" onClick={() => go("signup")}>
                Create an account
              </Btn>
              <Btn variant="link" onClick={() => go("forgot")}>
                Forgot password?
              </Btn>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

export function ResetPage({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const a = useAction();
  return (
    <main className="signin">
      <div className="signin-panel">
        <Brand />
        <h1>Choose a new password</h1>
        <p>You'll be logged in right after.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void a
              .run(() => resetPassword(token, password), "Password changed.")
              .then((ok) => {
                if (ok) onDone();
              });
          }}
        >
          <PasswordField label="New password" value={password} onChange={setPassword} fresh />
          <Btn type="submit" disabled={a.busy}>
            {a.busy ? "Please wait…" : "Save password"}
          </Btn>
        </form>
      </div>
    </main>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const a = useAction();
  return (
    <Modal
      title="Change password"
      description="You'll be logged out on your other devices."
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void a
            .run(() => changePassword(current, password), "Password changed.")
            .then((ok) => {
              if (ok) onClose();
            });
        }}
      >
        <PasswordField label="Current password" value={current} onChange={setCurrent} />
        <PasswordField label="New password" value={password} onChange={setPassword} fresh />
        <div className="form-actions">
          <Btn type="submit" disabled={a.busy}>
            {a.busy ? "Saving…" : "Change password"}
          </Btn>
        </div>
      </form>
    </Modal>
  );
}

function Starting() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="loading" role="status">
      {slow ? "Waking up the server. This can take a minute…" : "Loading…"}
    </div>
  );
}

export function Gate({
  children,
  adminOnly = false,
}: {
  children: ReactNode;
  adminOnly?: boolean;
}) {
  const { user, member, loading, failed } = useAuth();
  const a = useAction();
  if (loading && failed)
    return (
      <main className="access-page">
        <h1>AppTester didn't load</h1>
        <p>Check your connection and try again.</p>
        <Btn onClick={() => void refresh()}>Try again</Btn>
      </main>
    );
  if (loading) return <Starting />;
  if (!user) return <SignIn />;
  if (member?.status !== "active")
    return (
      <main className="access-page">
        <Brand />
        <h1>
          {member?.status === "pending"
            ? "Waiting for approval"
            : "You don't have access right now"}
        </h1>
        <p>
          {member?.status === "pending" ? (
            <>
              Your account <strong>{user.email}</strong> is ready. This page opens by itself as soon
              as the developer approves you.
            </>
          ) : (
            <>
              The developer has paused <strong>{user.email}</strong>. Ask them if you think this is
              a mistake.
            </>
          )}
        </p>
        <Btn variant="outline" disabled={a.busy} onClick={() => void a.run(logOut, null)}>
          Log out
        </Btn>
      </main>
    );
  return (
    <>
      <Nav />
      {adminOnly && member.role !== "admin" ? (
        <main className="access-page">
          <h1>This page is for the developer</h1>
          <p>Your own tests are on the Today page.</p>
          <Link className="btn btn-outline" to="/">
            Go to Today
          </Link>
        </main>
      ) : (
        <main className="content">{children}</main>
      )}
    </>
  );
}

function Nav() {
  const { member, user } = useAuth();
  const waiting = usePortal().members.filter((m) => m.status === "pending").length;
  const [changing, setChanging] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const a = useAction();
  const admin = member?.role === "admin";
  const items = [
    { to: "/", label: "Apps", on: path === "/" || path.startsWith("/apps") },
    { to: "/testers", label: "Testers", on: path === "/testers" },
    { to: "/issues", label: "Issues", on: path === "/issues" },
  ] as const;
  return (
    <header className="topbar">
      <div className="nav-inner">
        <Link to="/" className="brand-link" aria-label="AppTester home">
          <Brand />
        </Link>
        {admin && (
          <nav aria-label="Main">
            {items.map((i) => (
              <Link
                key={i.to}
                to={i.to}
                className={i.on ? "active" : ""}
                {...(i.on ? { "aria-current": "page" as const } : {})}
              >
                {i.label}
                {i.to === "/testers" && waiting > 0 && (
                  <span className="tab-count" title={`${waiting} waiting for approval`}>
                    {waiting}
                  </span>
                )}
              </Link>
            ))}
          </nav>
        )}
        <Menu.Root>
          <Menu.Trigger asChild>
            <button type="button" className="account">
              <span>{displayName(member ?? undefined)}</span>
              <ChevronDown size={15} />
            </button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="end" sideOffset={6} className="menu">
              <Menu.Label>{user?.email}</Menu.Label>
              {admin && (
                <Menu.Item asChild>
                  <Link to="/today">My own testing</Link>
                </Menu.Item>
              )}
              {!admin && <Menu.Item onSelect={() => setChanging(true)}>Change password</Menu.Item>}
              <Menu.Item disabled={a.busy} onSelect={() => void a.run(logOut, null)}>
                Log out
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
        {changing && <ChangePassword onClose={() => setChanging(false)} />}
      </div>
    </header>
  );
}
