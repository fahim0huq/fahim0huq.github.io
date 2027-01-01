import { useState } from "react";
import { adminFinish, deleteTask, newId, reorderTasks, saveTask, sendBack } from "@/lib/api";
import {
  displayName,
  formatTime,
  titleCase,
  type App,
  type Assignment,
  type Task,
} from "@/lib/portal";
import { usePortal } from "./auth";
import {
  Btn,
  Modal,
  Field,
  Choice,
  CheckBox,
  Submit,
  Confirm,
  Empty,
  Picture,
  StatusSource,
  useAction,
} from "./portal-ui";
import { Plus, ArrowUp, ArrowDown } from "lucide-react";
function TaskEditor({ appId, task, onClose }: { appId: string; task?: Task; onClose: () => void }) {
  const d = usePortal();
  const [title, setTitle] = useState(task?.title || ""),
    [instructions, setInstructions] = useState(task?.instructions || ""),
    [kind, setKind] = useState(task?.kind || "manual"),
    [target, setTarget] = useState(task?.link_target || "optin"),
    [custom, setCustom] = useState(task?.custom_url || ""),
    [event, setEvent] = useState(task?.event_key || ""),
    [proof, setProof] = useState(task?.needs_proof || false);
  const testers = d.members.filter((m) =>
    d.app_testers.some((at) => at.app_id === appId && at.member_id === m.id),
  );
  const [chosen, setChosen] = useState(
    task
      ? d.assignments.filter((a) => a.task_id === task.id).map((a) => a.member_id)
      : testers.map((m) => m.id),
  );
  const a = useAction();
  return (
    <Modal title={task ? "Edit task" : "Add task"} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(
            async () => {
              const id = task?.id ?? newId();
              const row: Task = {
                id,
                app_id: appId,
                title: title.trim(),
                instructions: instructions.trim(),
                kind,
                link_target: kind === "link" ? target : "",
                custom_url: kind === "link" && target === "custom" ? custom.trim() : "",
                event_key: kind === "event" ? event.trim() : "",
                needs_proof: kind === "manual" && proof,
                sort_order:
                  task?.sort_order ??
                  Math.max(
                    -1,
                    ...d.tasks.filter((t) => t.app_id === appId).map((t) => t.sort_order),
                  ) + 1,
              };
              await saveTask(d, row, !task, chosen);
              onClose();
            },
            task ? "Task updated." : "Task added.",
          );
        }}
      >
        <Field label="Task title">
          <input
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="Instructions">
          <textarea
            rows={3}
            maxLength={5000}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </Field>
        <Choice
          label="How it gets ticked"
          value={kind}
          onChange={(v) => setKind(v as Task["kind"])}
          options={[
            { value: "manual", label: "Tester marks it done" },
            { value: "link", label: "Ticks when they open a link" },
            { value: "daily", label: "Open the app every day" },
            { value: "event", label: "Ticks when the app reports it" },
          ]}
        />
        {kind === "link" && (
          <>
            <Choice
              label="Link target"
              value={target}
              onChange={setTarget}
              options={[
                { value: "optin", label: "Closed test opt-in" },
                { value: "install", label: "Install app" },
                { value: "apk", label: "APK download" },
                { value: "custom", label: "Custom link" },
              ]}
            />
            {target === "custom" && (
              <Field label="Custom URL">
                <input
                  type="url"
                  pattern="https?://.*"
                  required
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                />
              </Field>
            )}
          </>
        )}
        {kind === "event" && (
          <Field
            label="Event key"
            hint="Letters, numbers, - and _. Your app sends it with sendEvent()."
          >
            <input
              required
              maxLength={60}
              pattern="[A-Za-z0-9_\-]+"
              placeholder="scan_done"
              value={event}
              onChange={(e) => setEvent(e.target.value)}
            />
          </Field>
        )}
        {kind === "manual" && (
          <CheckBox
            label="Require a screenshot before marking done"
            checked={proof}
            onChange={setProof}
          />
        )}
        <fieldset>
          <legend>Assign to testers</legend>
          <CheckBox
            label="Select all"
            checked={testers.length > 0 && chosen.length === testers.length}
            onChange={(yes) => setChosen(yes ? testers.map((m) => m.id) : [])}
          />
          {testers.map((m) => (
            <CheckBox
              key={m.id}
              label={displayName(m)}
              checked={chosen.includes(m.id)}
              onChange={(yes) =>
                setChosen(yes ? [...chosen, m.id] : chosen.filter((x) => x !== m.id))
              }
            />
          ))}
          {!testers.length && (
            <p className="secondary">New testers will receive this task automatically.</p>
          )}
        </fieldset>
        <div className="form-actions">
          <Btn variant="outline" onClick={onClose}>
            Cancel
          </Btn>
          <Submit busy={a.busy} label={task ? "Save task" : "Add task"} />
        </div>
      </form>
    </Modal>
  );
}
function TaskDetail({ task, onClose }: { task: Task; onClose: () => void }) {
  const d = usePortal();
  const a = useAction();
  const [confirm, setConfirm] = useState<Assignment | null>(null);
  const assignments = d.assignments.filter((x) => x.task_id === task.id);
  return (
    <Modal
      title={task.title}
      {...(task.instructions ? { description: task.instructions } : {})}
      onClose={onClose}
    >
      <div className="assignment-list">
        {assignments.map((x) => {
          const m = d.members.find((m) => m.id === x.member_id);
          return (
            <article key={x.id}>
              <div className="row-between">
                <strong>{displayName(m)}</strong>
                <StatusSource status={x.status} source={x.done_source} />
              </div>
              {x.note && <p className="prewrap">{x.note}</p>}
              <Picture app={x.app_id} id={x.proof} alt={`Proof from ${displayName(m)}`} />
              <div className="row-between">
                <small className="secondary">
                  {x.status === "todo" && !x.note
                    ? "Nothing sent yet"
                    : `Updated ${formatTime(x.updated_at)}`}
                </small>
                {x.status === "todo" || x.status === "blocked" ? (
                  <Btn
                    variant="outline"
                    disabled={a.busy}
                    onClick={() => a.run(async () => adminFinish(x), "Marked done.")}
                  >
                    Mark done
                  </Btn>
                ) : (
                  <Btn variant="outline" disabled={a.busy} onClick={() => setConfirm(x)}>
                    Send back
                  </Btn>
                )}
              </div>
            </article>
          );
        })}
        {!assignments.length && <p>No testers assigned. Edit this task to choose testers.</p>}
      </div>
      {confirm && (
        <Confirm
          label="Send back"
          success="Sent back."
          danger={false}
          title="Send this task back?"
          description="It goes back to the tester's to-do list. Their note and screenshot stay."
          onClose={() => setConfirm(null)}
          onConfirm={async () => sendBack(confirm)}
        />
      )}
    </Modal>
  );
}
const kinds: Record<string, string> = {
  manual: "By the tester",
  link: "When a link is opened",
  daily: "By daily check-ins",
  event: "By the app",
};
/** The admin needs to know when a link task points at a link that isn't set. */
function linkMissing(task: Task, app: App | undefined) {
  if (!app || task.kind !== "link") return false;
  return task.link_target === "optin"
    ? !app.optin_url
    : task.link_target === "install"
      ? !app.install_url
      : task.link_target === "apk"
        ? !app.build_id
        : !task.custom_url;
}
function kindLabel(task: Task, app: App | undefined) {
  return linkMissing(task, app) ? (
    <span className="warn">Link missing. Add it in Settings.</span>
  ) : (
    (kinds[task.kind] ?? titleCase(task.kind))
  );
}
export function TasksPanel({ appId }: { appId: string }) {
  const d = usePortal();
  const app = d.apps.find((x) => x.id === appId);
  const tasks = d.tasks.filter((t) => t.app_id === appId);
  const [editing, setEditing] = useState<Task | "new" | null>(null),
    [remove, setRemove] = useState<Task | null>(null),
    [detail, setDetail] = useState<Task | null>(null);
  const a = useAction();
  return (
    <>
      <div className="section-header">
        <div>
          <h2>What testers do</h2>
          <p>Select a task to see each tester's answer.</p>
        </div>
        <Btn onClick={() => setEditing("new")}>
          <Plus size={16} />
          Add task
        </Btn>
      </div>
      <section className="surface">
        {tasks.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Task</th>
                  <th>How it gets ticked</th>
                  <th>Done</th>
                  <th>Order</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task, i) => {
                  const assignments = d.assignments.filter((x) => x.task_id === task.id);
                  const reorder = (offset: number) => {
                    const other = tasks[i + offset];
                    if (!other) return;
                    void a.run(async () => {
                      const order = [...tasks];
                      order[i] = other;
                      order[i + offset] = task;
                      await reorderTasks(order);
                    }, null);
                  };
                  return (
                    <tr key={task.id}>
                      <td>
                        <Btn variant="link" className="task-title" onClick={() => setDetail(task)}>
                          {task.title}
                        </Btn>
                        {task.needs_proof && <small>Screenshot required</small>}
                      </td>
                      <td>{kindLabel(task, app)}</td>
                      <td>
                        {assignments.filter((x) => x.status === "done").length}
                        <span className="secondary"> of {assignments.length}</span>
                      </td>
                      <td>
                        <div className="actions start">
                          <Btn
                            variant="ghost"
                            className="square"
                            aria-label={`Move ${task.title} up`}
                            disabled={i === 0 || a.busy}
                            onClick={() => reorder(-1)}
                          >
                            <ArrowUp size={16} />
                          </Btn>
                          <Btn
                            variant="ghost"
                            className="square"
                            aria-label={`Move ${task.title} down`}
                            disabled={i === tasks.length - 1 || a.busy}
                            onClick={() => reorder(1)}
                          >
                            <ArrowDown size={16} />
                          </Btn>
                        </div>
                      </td>
                      <td>
                        <div className="actions">
                          <Btn
                            variant="ghost"
                            aria-label={`Edit ${task.title}`}
                            onClick={() => setEditing(task)}
                          >
                            Edit
                          </Btn>
                          <Btn
                            variant="ghost"
                            className="danger"
                            aria-label={`Delete ${task.title}`}
                            onClick={() => setRemove(task)}
                          >
                            Delete
                          </Btn>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!tasks.length && (
          <Empty
            title="No tasks yet"
            description="Add what you want testers to try."
            action="Add task"
            onAction={() => setEditing("new")}
          />
        )}
      </section>
      {editing && (
        <TaskEditor
          appId={appId}
          {...(editing === "new" ? {} : { task: editing })}
          onClose={() => setEditing(null)}
        />
      )}{" "}
      {detail && (
        <TaskDetail
          task={d.tasks.find((t) => t.id === detail.id) || detail}
          onClose={() => setDetail(null)}
        />
      )}{" "}
      {remove && (
        <Confirm
          title="Delete task?"
          description={`Delete “${remove.title}” and its assignments. This cannot be undone.`}
          onClose={() => setRemove(null)}
          onConfirm={async () => deleteTask(remove)}
        />
      )}
    </>
  );
}
