import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check } from "lucide-react";
import { checkIn, putImage, reportIssue, setTaskStatus } from "@/lib/api";
import {
  daysDone,
  formatDay,
  formatTime,
  safeUrl,
  titleCase,
  type App,
  type Assignment,
  type Task,
} from "@/lib/portal";
import { useAuth, usePortal } from "./auth";
import { DayStrip } from "./progress";
import {
  AppIcon,
  Btn,
  Choice,
  Copy,
  Empty,
  External,
  Field,
  Modal,
  PageHeader,
  Picture,
  StatusSource,
  useAction,
} from "./portal-ui";

interface Item {
  task: Task;
  assignment: Assignment;
}

function useMemberId() {
  return useAuth().member?.id ?? "";
}

/** My tasks for one app, in the developer's order. */
function useItems(appId: string): Item[] {
  const d = usePortal();
  const me = useMemberId();
  return d.tasks
    .filter((t) => t.app_id === appId)
    .flatMap((task) => {
      const assignment = d.assignments.find((a) => a.task_id === task.id && a.member_id === me);
      return assignment ? [{ task, assignment }] : [];
    });
}

/** The one button that matters each day: opens the app and records today. */
function OpenApp({ app }: { app: App }) {
  const d = usePortal();
  const me = useMemberId();
  const a = useAction();
  const today = d.checkins.some(
    (c) => c.app_id === app.id && c.member_id === me && c.day === d.today,
  );
  const install = safeUrl(app.install_url);
  const record = () => {
    // A day can only be written once.
    if (!today)
      void a.run(() => checkIn(app.id, me, install ? "auto" : "tester"), "Today is counted.");
  };
  if (app.status !== "active")
    return (
      <p className="notice">
        {app.status === "paused"
          ? "This test is paused. Nothing to do right now."
          : "This test is finished. Thank you for testing."}
      </p>
    );
  return (
    <div className="open-app">
      {install ? (
        <a
          className={`btn ${today ? "btn-outline" : "btn-default"} btn-big`}
          href={install}
          target="_blank"
          rel="noopener noreferrer"
          onClick={record}
        >
          {today ? "Open again" : "Open app"}
        </a>
      ) : (
        !today && (
          <Btn className="btn-big" disabled={a.busy} onClick={record}>
            I opened the app today
          </Btn>
        )
      )}
      {today && (
        <p className="done-today">
          <Check size={16} strokeWidth={2.5} /> Done for today
        </p>
      )}
    </div>
  );
}

function FinishTask({ item, onClose }: { item: Item; onClose: () => void }) {
  const { task, assignment } = item;
  const [note, setNote] = useState(assignment.note);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const a = useAction();
  const send = (status: "done" | "blocked") => {
    if (status === "done" && task.needs_proof && !file && !assignment.proof) {
      setProblem("Add a screenshot first.");
      return;
    }
    if (status === "blocked" && !note.trim()) {
      setProblem("Write a short note about what stopped you.");
      return;
    }
    setProblem("");
    void a
      .run(
        async () => {
          const shot = file ? await putImage(assignment.app_id, file) : assignment.proof;
          await setTaskStatus(assignment, status, "tester", note.trim(), shot);
        },
        status === "done" ? "Task done." : "Sent to the developer.",
      )
      .then((ok) => {
        if (ok) onClose();
      });
  };
  return (
    <Modal
      title={task.title}
      {...(task.instructions ? { description: task.instructions } : {})}
      onClose={onClose}
    >
      <Field label="Note (optional)">
        <textarea
          rows={4}
          maxLength={5000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <Field
        label={task.needs_proof ? "Screenshot" : "Screenshot (optional)"}
        hint={
          assignment.proof && !file
            ? "You already sent one. Choose another to replace it."
            : "PNG, JPEG or WebP."
        }
      >
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </Field>
      {problem && (
        <p className="error-text" role="alert">
          {problem}
        </p>
      )}
      <div className="form-actions">
        <Btn variant="outline" disabled={a.busy} onClick={() => send("blocked")}>
          I'm stuck
        </Btn>
        <Btn disabled={a.busy} onClick={() => send("done")}>
          {a.busy ? "Sending…" : "Mark done"}
        </Btn>
      </div>
    </Modal>
  );
}

function Download({
  app,
  again = false,
  link = false,
  onOpen,
}: {
  app: App;
  again?: boolean;
  link?: boolean;
  onOpen?: () => void;
}) {
  const size = Math.max(1, Math.round(app.build_size / 1_000_000));
  return (
    <a
      className={link ? "external" : `btn ${again ? "btn-ghost" : "btn-outline"}`}
      href={`/api/build/${app.id}`}
      download
      {...(onOpen ? { onClick: onOpen } : {})}
    >
      {link ? `Download APK (${size} MB)` : again ? "Download again" : "Download"}
    </a>
  );
}

function LinkButton({ item, app }: { item: Item; app: App }) {
  const { task, assignment } = item;
  const a = useAction();
  const done = assignment.status === "done";
  const tick = () => {
    if (!done) void a.run(() => setTaskStatus(assignment, "done", "auto"), null);
  };
  if (task.link_target === "apk")
    return app.build_id ? (
      <Download app={app} again={done} onOpen={tick} />
    ) : (
      <small className="secondary">Link coming soon</small>
    );
  const url = safeUrl(
    task.link_target === "optin"
      ? app.optin_url
      : task.link_target === "install"
        ? app.install_url
        : task.custom_url,
  );
  const label =
    task.link_target === "optin"
      ? "Join test"
      : task.link_target === "install"
        ? "Install"
        : "Open link";
  if (!url) return <small className="secondary">Link coming soon</small>;
  return (
    <a
      className={`btn ${done ? "btn-ghost" : "btn-outline"}`}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={tick}
    >
      {done ? "Open again" : label}
    </a>
  );
}

function TaskRow({ item, app }: { item: Item; app: App }) {
  const d = usePortal();
  const { task, assignment } = item;
  const [open, setOpen] = useState(false);
  const a = useAction();
  const active = app.status === "active";
  const done = assignment.status === "done";
  return (
    <li className={`task-row ${assignment.status}`}>
      <span className={`tick ${assignment.status}`} aria-hidden="true">
        {done && <Check size={13} strokeWidth={3} />}
      </span>
      <div className="task-main">
        <strong>{task.title}</strong>
        {!done && task.instructions && <p>{task.instructions}</p>}
        {task.kind === "event" && !done && <p>Ticks itself when you use this feature.</p>}
        {task.kind === "daily" && !done && (
          <p>
            {daysDone(d, app.id, assignment.member_id)} of {app.target_days} days so far. Ticks
            itself.
          </p>
        )}
        {(done || assignment.status === "blocked" || assignment.done_source === "admin") && (
          <StatusSource status={assignment.status} source={assignment.done_source} mine />
        )}
      </div>
      {active && (
        <div className="task-action">
          {task.kind === "manual" &&
            (done ? (
              <Btn
                variant="ghost"
                disabled={a.busy}
                aria-label={`Undo ${task.title}`}
                onClick={() => void a.run(() => setTaskStatus(assignment, "todo", "tester"), null)}
              >
                Undo
              </Btn>
            ) : (
              <Btn
                variant="outline"
                aria-label={`Finish ${task.title}`}
                onClick={() => setOpen(true)}
              >
                {assignment.status === "blocked" ? "Update" : "Finish"}
              </Btn>
            ))}
          {task.kind === "link" && <LinkButton item={item} app={app} />}
        </div>
      )}
      {open && <FinishTask item={item} onClose={() => setOpen(false)} />}
    </li>
  );
}

function TodayApp({ app }: { app: App }) {
  const me = useMemberId();
  const d = usePortal();
  const items = useItems(app.id);
  const left = items.filter((x) => x.task.kind !== "daily" && x.assignment.status !== "done");
  const today = d.checkins.some(
    (c) => c.app_id === app.id && c.member_id === me && c.day === d.today,
  );
  return (
    <section className="surface today-app">
      <Link to="/today/$appId" params={{ appId: app.id }} className="today-head">
        <AppIcon app={app} />
        <span>
          <strong>{app.name}</strong>
          <small>{app.version ? `Version ${app.version}` : "See details"}</small>
        </span>
        <span className="today-more">Details</span>
      </Link>
      <DayStrip app={app} memberId={me} />
      <OpenApp app={app} />
      {app.status === "active" && left.length > 0 && (
        <ul className="task-list">
          {left.map((item) => (
            <TaskRow key={item.assignment.id} item={item} app={app} />
          ))}
        </ul>
      )}
      {app.status === "active" && !left.length && today && (
        <p className="all-done">All done for today. See you tomorrow.</p>
      )}
    </section>
  );
}

export function TesterHome() {
  const d = usePortal();
  const me = useMemberId();
  const rank: Record<string, number> = { active: 0, paused: 1, finished: 2 };
  const apps = d.apps
    .filter((app) => d.app_testers.some((x) => x.app_id === app.id && x.member_id === me))
    .sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3));
  return (
    <div className="narrow">
      <PageHeader title="Today" subtitle={formatDay(d.today)} />
      {apps.map((app) => (
        <TodayApp key={app.id} app={app} />
      ))}
      {!apps.length && (
        <section className="surface">
          <Empty
            title="No apps to test yet"
            description="You're on the list. Apps show up here as soon as the developer assigns one to you."
          />
        </section>
      )}
    </div>
  );
}

function ReportForm({ app, onClose }: { app: App; onClose: () => void }) {
  const me = useMemberId();
  const items = useItems(app.id);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [severity, setSeverity] = useState("medium");
  const [device, setDevice] = useState(() => navigator.userAgent.slice(0, 1000));
  const [taskId, setTaskId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const a = useAction();
  return (
    <Modal title="Report a problem" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void a
            .run(async () => {
              const shot = file ? await putImage(app.id, file) : "";
              await reportIssue(app.id, {
                email: me,
                task: taskId,
                title: title.trim(),
                details: details.trim(),
                severity,
                device: device.trim(),
                shot,
              });
            }, "Report sent. Thank you.")
            .then((ok) => {
              if (ok) onClose();
            });
        }}
      >
        <Field label="What went wrong?">
          <input
            required
            pattern=".*\S.*"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="The save button does nothing"
          />
        </Field>
        <Field label="What did you do before it happened?">
          <textarea
            required
            rows={4}
            maxLength={5000}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </Field>
        <Choice
          label="How bad is it?"
          value={severity}
          onChange={setSeverity}
          options={[
            { value: "low", label: "Small, I can ignore it" },
            { value: "medium", label: "Annoying, but I can continue" },
            { value: "high", label: "I can't use the app" },
          ]}
        />
        {items.length > 0 && (
          <Choice
            label="Related task (optional)"
            value={taskId}
            onChange={setTaskId}
            options={[
              { value: "", label: "None" },
              ...items.map((x) => ({ value: x.task.id, label: x.task.title })),
            ]}
          />
        )}
        <Field label="Screenshot (optional)" hint="PNG, JPEG or WebP.">
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
        <Field label="Your phone" hint="Filled in for you. Add the model if you know it.">
          <input maxLength={1000} value={device} onChange={(e) => setDevice(e.target.value)} />
        </Field>
        <div className="form-actions">
          <Btn variant="outline" onClick={onClose}>
            Cancel
          </Btn>
          <Btn type="submit" disabled={a.busy}>
            {a.busy ? "Sending…" : "Send report"}
          </Btn>
        </div>
      </form>
    </Modal>
  );
}

export function TesterApp({ app }: { app: App }) {
  const d = usePortal();
  const { member } = useAuth();
  const me = useMemberId();
  const items = useItems(app.id);
  const [reporting, setReporting] = useState(false);
  const issues = d.issues.filter((i) => i.app_id === app.id && i.member_id === me);
  const done = items.filter((x) => x.assignment.status === "done").length;
  return (
    <div className="narrow">
      <Link to={member?.role === "admin" ? "/today" : "/"} className="back-link">
        <ArrowLeft size={15} />
        Today
      </Link>
      <div className="app-page-heading">
        <AppIcon app={app} />
        <div>
          <h1>{app.name}</h1>
          {app.version && <p>Version {app.version}</p>}
        </div>
      </div>
      <section className="surface today-app">
        <DayStrip app={app} memberId={me} />
        <OpenApp app={app} />
        {app.description && <p className="prewrap pad">{app.description}</p>}
        {(app.optin_url || app.install_url || app.build_id) && (
          <div className="link-row">
            <External url={app.optin_url}>Join the test</External>
            <External url={app.install_url}>Install page</External>
            {app.build_id && <Download app={app} link />}
          </div>
        )}
      </section>
      {app.whats_new && (
        <section className="block">
          <h2>What's new</h2>
          <p className="prewrap">{app.whats_new}</p>
        </section>
      )}
      <section className="block">
        <div className="section-header">
          <h2>Your tasks</h2>
          {items.length > 0 && (
            <span className="secondary">
              {done} of {items.length} done
            </span>
          )}
        </div>
        <div className="surface">
          {items.length ? (
            <ul className="task-list">
              {items.map((item) => (
                <TaskRow key={item.assignment.id} item={item} app={app} />
              ))}
            </ul>
          ) : (
            <Empty title="No tasks yet" description="Just open the app each day for now." />
          )}
        </div>
      </section>
      <section className="block">
        <div className="section-header">
          <h2>Problems you found</h2>
          {app.status === "active" && (
            <Btn variant="outline" onClick={() => setReporting(true)}>
              Report a problem
            </Btn>
          )}
        </div>
        {issues.length > 0 ? (
          <div className="surface">
            <ul className="report-list">
              {issues.map((i) => (
                <li key={i.id}>
                  <div className="row-between">
                    <strong>{i.title}</strong>
                    <span className={`status-text ${i.status}`}>{titleCase(i.status)}</span>
                  </div>
                  <small className="secondary">{formatTime(i.created_at)}</small>
                  <p className="prewrap">{i.details}</p>
                  <Picture app={app.id} id={i.shot} alt="Your screenshot" />
                  {i.admin_reply && (
                    <p className="reply prewrap">
                      <strong>Developer:</strong> {i.admin_reply}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="secondary">Nothing reported yet.</p>
        )}
      </section>
      <section className="block">
        <h2>Your tester code</h2>
        <p className="secondary">If the app asks for a code, type this one. It's only for you.</p>
        <div className="key-row">
          <code>{member?.tester_code}</code>
          <Copy text={member?.tester_code ?? ""} />
        </div>
      </section>
      {reporting && <ReportForm app={app} onClose={() => setReporting(false)} />}
    </div>
  );
}
