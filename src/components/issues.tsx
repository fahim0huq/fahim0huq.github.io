import { useState } from "react";
import { usePortal } from "./auth";
import { updateIssue } from "@/lib/api";
import { displayName, formatTime, titleCase, type Issue } from "@/lib/portal";
import {
  Modal,
  Field,
  Choice,
  Submit,
  PageHeader,
  Empty,
  Btn,
  Picture,
  useAction,
} from "./portal-ui";
export function IssueDetail({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const d = usePortal();
  const [status, setStatus] = useState(issue.status),
    [reply, setReply] = useState(issue.admin_reply);
  const a = useAction();
  const member = d.members.find((m) => m.id === issue.member_id);
  return (
    <Modal
      title={issue.title}
      description={`${d.apps.find((a) => a.id === issue.app_id)?.name || "App"} · ${displayName(member)} · ${issue.severity} severity`}
      onClose={onClose}
    >
      <p className="prewrap">{issue.details}</p>
      <div className="detail-meta">
        <span>Device</span>
        <p>{issue.device || "Not provided"}</p>
        <span>Reported</span>
        <p>{formatTime(issue.created_at)}</p>
      </div>
      <Picture app={issue.app_id} id={issue.shot} alt="Reported problem screenshot" />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await updateIssue(issue.app_id, issue.id, status, reply.trim());
            onClose();
          }, "Issue updated.");
        }}
      >
        <Choice
          label="Status"
          value={status}
          onChange={setStatus}
          options={["open", "fixing", "closed"]}
        />
        <Field label="Reply to tester">
          <textarea
            rows={3}
            maxLength={5000}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
          />
        </Field>
        <div className="form-actions">
          <Submit busy={a.busy} />
        </div>
      </form>
    </Modal>
  );
}
export function IssuesList({
  appId,
  status = "all",
  severity = "all",
  onFilter,
}: {
  appId?: string;
  status?: string;
  severity?: string;
  onFilter?: (status: string, severity: string) => void;
}) {
  const d = usePortal();
  const [detail, setDetail] = useState<Issue | null>(null);
  const issues = d.issues.filter(
    (i) =>
      (!appId || i.app_id === appId) &&
      (status === "all" || i.status === status) &&
      (severity === "all" || i.severity === severity),
  );
  return (
    <>
      {onFilter && d.issues.some((i) => !appId || i.app_id === appId) && (
        <div className="filter-row">
          <Choice
            label="Status"
            value={status}
            onChange={(s) => onFilter(s, severity)}
            options={["all", "open", "fixing", "closed"]}
          />
          <Choice
            label="Severity"
            value={severity}
            onChange={(s) => onFilter(status, s)}
            options={["all", "low", "medium", "high"]}
          />
        </div>
      )}
      <section className="surface">
        {issues.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Problem</th>
                  {!appId && <th>App</th>}
                  <th>Tester</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th>Reported</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Btn variant="link" className="task-title" onClick={() => setDetail(i)}>
                        {i.title}
                      </Btn>
                    </td>
                    {!appId && <td>{d.apps.find((a) => a.id === i.app_id)?.name}</td>}
                    <td>{displayName(d.members.find((m) => m.id === i.member_id))}</td>
                    <td>
                      <span className={i.severity === "high" ? "danger" : ""}>
                        {titleCase(i.severity)}
                      </span>
                    </td>
                    <td>{titleCase(i.status)}</td>
                    <td>{formatTime(i.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!issues.length && (
          <Empty
            title={
              status === "all" && severity === "all" ? "No problems reported" : "No matching issues"
            }
            description={
              status === "all" && severity === "all"
                ? "When a tester reports a problem, you can review it and reply here."
                : "Try another status or severity to see more reports."
            }
          />
        )}
      </section>
      {detail && <IssueDetail issue={detail} onClose={() => setDetail(null)} />}
    </>
  );
}
export function IssuesPage({
  status,
  severity,
  onFilter,
}: {
  status: string;
  severity: string;
  onFilter: (status: string, severity: string) => void;
}) {
  return (
    <>
      <PageHeader title="Issues" />
      <IssuesList status={status} severity={severity} onFilter={onFilter} />
    </>
  );
}
