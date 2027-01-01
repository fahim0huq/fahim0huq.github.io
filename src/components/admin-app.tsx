import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { usePortal } from "./auth";
import { AppEditor } from "./app-editor";
import { ProgressGrid } from "./progress";
import { TasksPanel } from "./tasks";
import { AppTesters } from "./members";
import { IssuesList } from "./issues";
import { Btn, AppIcon, Confirm, Copy, Empty, External } from "./portal-ui";
import { deleteApp, replaceKey } from "@/lib/api";
import { flutterSnippet, platformNames, titleCase, type App } from "@/lib/portal";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";
function Settings({ app }: { app: App }) {
  const d = usePortal();
  const [editing, setEditing] = useState(false),
    [remove, setRemove] = useState(false),
    [regenerate, setRegenerate] = useState(false),
    [reveal, setReveal] = useState(false),
    [snippet, setSnippet] = useState(false);
  const key = d.keys.find((k) => k.app_id === app.id)?.api_key || "";
  const navigate = useNavigate();
  const code = flutterSnippet(key);
  return (
    <div className="settings">
      <section className="surface settings-section">
        <div className="section-header">
          <div>
            <h2>App details</h2>
          </div>
          <Btn variant="outline" onClick={() => setEditing(true)}>
            Edit app
          </Btn>
        </div>
        <dl>
          <div>
            <dt>Package name</dt>
            <dd>{app.package_name || "Not set"}</dd>
          </div>
          <div>
            <dt>Platform</dt>
            <dd>{platformNames[app.platform]}</dd>
          </div>
          <div>
            <dt>Current version</dt>
            <dd>{app.version || "Not set"}</dd>
          </div>
          <div>
            <dt>Opt-in link</dt>
            <dd>{app.optin_url ? <External url={app.optin_url}>Open</External> : "Not set"}</dd>
          </div>
          <div>
            <dt>Install link</dt>
            <dd>{app.install_url ? <External url={app.install_url}>Open</External> : "Not set"}</dd>
          </div>
          <div>
            <dt>APK</dt>
            <dd>{app.build_id ? "Uploaded" : "Not uploaded"}</dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd>
              {app.target_testers} testers · {app.target_days} days
            </dd>
          </div>
        </dl>
      </section>
      <section className="surface settings-section">
        <h2>Auto check</h2>
        <p>
          Add a few lines to your app and it reports every launch here, so you know testers really
          opened it. Without this, a day counts when the tester taps Open app.
        </p>
        <div className="key-row">
          <code aria-label="App API key">{reveal ? key : "••••••••••••••••••••••••••••••••"}</code>
          <Btn
            variant="ghost"
            className="square"
            onClick={() => setReveal(!reveal)}
            aria-label={reveal ? "Hide key" : "Reveal key"}
          >
            {reveal ? <EyeOff size={18} /> : <Eye size={18} />}
          </Btn>
          <Copy text={key} label="Copy key" />
          <Btn variant="outline" onClick={() => setRegenerate(true)}>
            New key
          </Btn>
        </div>
        <h3>Add it to your Flutter app</h3>
        <p>
          Add the http and shared_preferences packages, then paste the code. Ask each tester for
          their tester code once. It's on their app page.
        </p>
        <div className="actions">
          <Btn variant="outline" onClick={() => setSnippet(!snippet)}>
            {snippet ? "Hide code" : "Show code"}
          </Btn>
          <Copy text={code} label="Copy code" />
        </div>
        {snippet && <pre className="code-snippet">{code}</pre>}
      </section>
      <section className="surface settings-section danger-section">
        <h2>Delete this app</h2>
        <p>Permanently remove this app, its tasks, check-ins, and reports.</p>
        <Btn variant="outline" className="danger" onClick={() => setRemove(true)}>
          Delete app
        </Btn>
      </section>
      {editing && <AppEditor app={app} onClose={() => setEditing(false)} />}{" "}
      {remove && (
        <Confirm
          label="Delete app"
          success="App deleted."
          title="Delete this app?"
          description="This permanently removes the test and all its records."
          typed={app.name}
          onClose={() => setRemove(false)}
          onConfirm={async () => {
            await deleteApp(app);
            void navigate({ to: "/" });
          }}
        />
      )}
      {regenerate && (
        <Confirm
          label="Make a new key"
          success="New key ready."
          title="Make a new key?"
          description="The old key stops working right away. Put the new one in your app."
          onClose={() => setRegenerate(false)}
          onConfirm={() => replaceKey(d, app.id)}
        />
      )}
    </div>
  );
}
export function AdminApp({
  app,
  tab,
  status,
  severity,
  onTab,
  onFilter,
}: {
  app: App;
  tab: string;
  status: string;
  severity: string;
  onTab: (tab: string) => void;
  onFilter: (status: string, severity: string) => void;
}) {
  const d = usePortal();
  const issueCount = d.issues.filter((i) => i.app_id === app.id && i.status !== "closed").length;
  return (
    <>
      <Link to="/" className="back-link">
        <ArrowLeft size={15} />
        All apps
      </Link>
      <div className="app-page-heading">
        <AppIcon app={app} />
        <div>
          <h1>{app.name}</h1>
          <p>
            {platformNames[app.platform]}
            {app.version ? ` · Version ${app.version}` : ""} ·{" "}
            <span className={`status-text ${app.status}`}>{titleCase(app.status)}</span>
          </p>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="App sections">
        {["progress", "tasks", "testers", "issues", "settings"].map((t) => (
          <button
            role="tab"
            aria-selected={tab === t}
            key={t}
            className={tab === t ? "active" : ""}
            onClick={() => onTab(t)}
          >
            {titleCase(t)}
            {t === "issues" && issueCount > 0 ? (
              <span className="tab-count">{issueCount}</span>
            ) : null}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "progress" ? (
          <ProgressGrid app={app} />
        ) : tab === "tasks" ? (
          <TasksPanel appId={app.id} />
        ) : tab === "testers" ? (
          <AppTesters appId={app.id} />
        ) : tab === "issues" ? (
          <IssuesList appId={app.id} status={status} severity={severity} onFilter={onFilter} />
        ) : (
          <Settings app={app} />
        )}
      </div>
    </>
  );
}
export function MissingApp() {
  return (
    <Empty
      title="App not available"
      description="This app may have been removed, or you have not been assigned to it."
    />
  );
}
