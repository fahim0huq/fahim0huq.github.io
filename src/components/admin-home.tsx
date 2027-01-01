import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { usePortal } from "./auth";
import { PageHeader, Empty, Btn, AppIcon } from "./portal-ui";
import { platformNames, titleCase } from "@/lib/portal";
import { AppEditor } from "./app-editor";
import { Plus } from "lucide-react";
export function AdminHome() {
  const d = usePortal();
  const [adding, setAdding] = useState(false);
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title="Apps">
        <Btn onClick={() => setAdding(true)}>
          <Plus size={16} />
          Add app
        </Btn>
      </PageHeader>
      <section className="surface">
        {d.apps.length > 0 && (
          <div className="table-scroll">
            <table className="apps-table">
              <thead>
                <tr>
                  <th>App</th>
                  <th>Testers joined</th>
                  <th>Checked in today</th>
                  <th>Tasks done</th>
                  <th>Open issues</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.apps.map((app) => {
                  const ats = d.app_testers.filter((x) => x.app_id === app.id);
                  const joined = ats.filter(
                    (x) => d.members.find((m) => m.id === x.member_id)?.joined_at,
                  );
                  const checked = d.checkins.filter(
                    (c) =>
                      c.app_id === app.id &&
                      c.day === d.today &&
                      joined.some((x) => x.member_id === c.member_id),
                  );
                  const tasks = d.tasks.filter((t) => t.app_id === app.id);
                  const assignments = d.assignments.filter((x) =>
                    tasks.some((t) => t.id === x.task_id),
                  );
                  const percent = assignments.length
                    ? Math.round(
                        (assignments.filter((x) => x.status === "done").length /
                          assignments.length) *
                          100,
                      )
                    : 0;
                  return (
                    <tr key={app.id}>
                      <td>
                        <Link
                          className="app-name-link"
                          to="/apps/$appId"
                          params={{ appId: app.id }}
                        >
                          <AppIcon app={app} />
                          <div>
                            <strong>{app.name}</strong>
                            <small>
                              {app.version ? `Version ${app.version}` : platformNames[app.platform]}
                            </small>
                          </div>
                        </Link>
                      </td>
                      <td>
                        {joined.length} <span className="secondary">of {app.target_testers}</span>
                      </td>
                      <td>
                        {checked.length} <span className="secondary">of {joined.length}</span>
                      </td>
                      <td>
                        {assignments.length ? (
                          `${percent}%`
                        ) : (
                          <span className="secondary">None yet</span>
                        )}
                      </td>
                      <td>
                        {
                          d.issues.filter((i) => i.app_id === app.id && i.status !== "closed")
                            .length
                        }
                      </td>
                      <td>
                        <span className={`status-text ${app.status}`}>{titleCase(app.status)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!d.apps.length && (
          <Empty
            title="Add your first app"
            description="Then pick who tests it. Only people you add can see anything here."
            action="Add app"
            onAction={() => setAdding(true)}
          />
        )}
      </section>
      {adding && (
        <AppEditor
          onClose={() => setAdding(false)}
          onSaved={(id) => {
            void navigate({ to: "/apps/$appId", params: { appId: id } });
          }}
        />
      )}
    </>
  );
}
