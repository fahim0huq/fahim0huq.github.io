import { useState } from "react";
import { addTesters, removeFromApp, removeMember, resetLink, updateMember } from "@/lib/api";
import { displayName, formatDay, formatTime, siteUrl, type App, type Member } from "@/lib/portal";
import { usePortal } from "./auth";
import {
  Modal,
  Field,
  Btn,
  Submit,
  CheckBox,
  Copy,
  PageHeader,
  Empty,
  Confirm,
  useAction,
} from "./portal-ui";
import { Plus } from "lucide-react";
export function InviteForm({ onClose, app }: { onClose: () => void; app?: App | undefined }) {
  const message = `You're invited to test ${app ? app.name : "my apps"}.\n\n1. Open ${siteUrl()}\n2. Create an account with the Gmail you use on Google Play\n3. I'll approve you, then your task list appears\n4. Open the app every day\n\nThank you!`;
  return (
    <Modal
      title="Invite testers"
      description="Send this to the people you picked. They can't see anything until you approve them."
      onClose={onClose}
    >
      <div className="message-box">{message}</div>
      <div className="actions">
        <Copy text={message} label="Copy message" variant="default" />
        <a
          className="btn btn-outline"
          href={`https://wa.me/?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Share on WhatsApp
        </a>
      </div>
    </Modal>
  );
}
function Approve({ people, onClose }: { people: Member[]; onClose: () => void }) {
  const d = usePortal();
  const open = d.apps.filter((x) => x.status === "active");
  const [apps, setApps] = useState<string[]>(open.length === 1 ? open.map((x) => x.id) : []);
  const a = useAction();
  const one = people.length === 1 ? people[0] : undefined;
  return (
    <Modal
      title={one ? `Approve ${displayName(one)}` : `Approve ${people.length} testers`}
      description={people.map((m) => m.email).join(", ")}
      onClose={onClose}
    >
      <fieldset>
        <legend>Which apps should they test?</legend>
        {open.map((app) => (
          <CheckBox
            key={app.id}
            label={app.name}
            checked={apps.includes(app.id)}
            onChange={(yes) => setApps(yes ? [...apps, app.id] : apps.filter((x) => x !== app.id))}
          />
        ))}
        {!open.length && <p className="secondary">No apps yet. You can assign them later.</p>}
      </fieldset>
      <div className="form-actions">
        <Btn variant="outline" onClick={onClose}>
          Cancel
        </Btn>
        <Btn
          disabled={a.busy}
          onClick={() =>
            void a
              .run(
                () =>
                  addTesters(
                    d,
                    people.map((m) => m.id),
                    apps,
                  ),
                "Approved.",
              )
              .then((ok) => {
                if (ok) onClose();
              })
          }
        >
          {a.busy ? "Approving…" : "Approve"}
        </Btn>
      </div>
    </Modal>
  );
}
function ResetLink({
  member,
  link,
  onClose,
}: {
  member: Member;
  link: string;
  onClose: () => void;
}) {
  const text = `Here is your AppTester link to choose a new password. It works once, for 24 hours:\n${link}`;
  return (
    <Modal
      title="Password reset link"
      description={`Send this only to ${displayName(member)}. Anyone with the link can log in as them.`}
      onClose={onClose}
    >
      <div className="message-box">{link}</div>
      <div className="actions">
        <Copy text={text} label="Copy message" variant="default" />
        <a
          className="btn btn-outline"
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Share on WhatsApp
        </a>
      </div>
    </Modal>
  );
}
function EditMember({ member, onClose }: { member: Member; onClose: () => void }) {
  const [name, setName] = useState(member.name);
  const a = useAction();
  return (
    <Modal title="Edit tester" description={member.email} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void a.run(async () => {
            await updateMember(member.id, { name: name.trim() });
            onClose();
          }, "Name updated.");
        }}
      >
        <Field label="Name">
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="form-actions">
          <Submit busy={a.busy} />
        </div>
      </form>
    </Modal>
  );
}
export function MembersPage() {
  const d = usePortal();
  const [invite, setInvite] = useState(false),
    [editing, setEditing] = useState<Member | null>(null),
    [remove, setRemove] = useState<Member | null>(null),
    [approve, setApprove] = useState<Member[] | null>(null),
    [reset, setReset] = useState<{ member: Member; link: string } | null>(null),
    [query, setQuery] = useState("");
  const a = useAction();
  const waiting = d.members.filter((m) => m.status === "pending");
  const approved = d.members.filter((m) => m.status !== "pending");
  const others = approved.filter((m) => m.role !== "admin");
  const members = approved.filter((m) =>
    `${m.email} ${m.name}`.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <>
      <PageHeader title="Testers" subtitle="Only people you approve can see your apps.">
        {others.length > 0 && (
          <Copy text={others.map((m) => m.email).join(", ")} label="Copy all emails" />
        )}
        <Btn onClick={() => setInvite(true)}>
          <Plus size={16} />
          Invite testers
        </Btn>
      </PageHeader>
      {waiting.length > 0 && (
        <section className="surface waiting-list">
          <div className="row-between">
            <h2>Waiting for your approval</h2>
            {waiting.length > 1 && (
              <Btn variant="outline" onClick={() => setApprove(waiting)}>
                Approve all {waiting.length}
              </Btn>
            )}
          </div>
          <ul>
            {waiting.map((m) => (
              <li key={m.id}>
                <div>
                  <strong>{displayName(m)}</strong>
                  <small>
                    {m.email} · {formatTime(m.joined_at ?? "")}
                  </small>
                </div>
                <div className="actions">
                  <Btn variant="ghost" className="danger" onClick={() => setRemove(m)}>
                    Decline
                  </Btn>
                  <Btn onClick={() => setApprove([m])}>Approve</Btn>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {approved.length > 8 && (
        <div className="filter-row">
          <Field label="Search testers">
            <input
              type="search"
              placeholder="Name or email"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </Field>
        </div>
      )}
      <section className="surface">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Name and email</th>
                <th>Access</th>
                <th>Apps assigned</th>
                <th>Last check-in</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const apps = d.apps.filter((app) =>
                  d.app_testers.some((at) => at.app_id === app.id && at.member_id === m.id),
                );
                const last = d.checkins
                  .filter((c) => c.member_id === m.id)
                  .map((c) => c.day)
                  .sort()
                  .at(-1);
                return (
                  <tr key={m.id}>
                    <td>
                      <strong>
                        {displayName(m)}
                        {m.role === "admin" && <span className="secondary"> · Admin</span>}
                      </strong>
                      <small>{m.email}</small>
                    </td>
                    <td>
                      <span className={`status-text ${m.status === "active" ? "joined" : ""}`}>
                        {m.status === "paused" ? "Paused" : "Active"}
                      </span>
                    </td>
                    <td>
                      {apps.map((x) => x.name).join(", ") || (
                        <span className="secondary">None yet</span>
                      )}
                    </td>
                    <td>{last ? formatDay(last) : <span className="secondary">None yet</span>}</td>
                    <td>
                      <div className="actions">
                        <Btn variant="ghost" disabled={a.busy} onClick={() => setEditing(m)}>
                          Edit name
                        </Btn>
                        {m.role !== "admin" && (
                          <>
                            <Btn
                              variant="ghost"
                              disabled={a.busy}
                              onClick={() =>
                                void a.run(async () => {
                                  setReset({ member: m, link: await resetLink(m.id) });
                                }, null)
                              }
                            >
                              Reset password
                            </Btn>
                            <Btn
                              variant="ghost"
                              disabled={a.busy}
                              onClick={() =>
                                a.run(
                                  async () =>
                                    updateMember(m.id, {
                                      status: m.status === "active" ? "paused" : "active",
                                    }),
                                  m.status === "active" ? "Tester paused." : "Tester resumed.",
                                )
                              }
                            >
                              {m.status === "active" ? "Pause" : "Resume"}
                            </Btn>
                            <Btn variant="ghost" className="danger" onClick={() => setRemove(m)}>
                              Remove
                            </Btn>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {(!members.length || (!query && !others.length && !waiting.length)) && (
          <Empty
            title={query ? "No matching testers" : "No testers yet"}
            description={
              query
                ? "Try a different name or email."
                : "Send the invitation to the people you picked. They sign up, then you approve them here."
            }
            {...(!query ? { action: "Invite testers", onAction: () => setInvite(true) } : {})}
          />
        )}
      </section>
      {invite && <InviteForm onClose={() => setInvite(false)} />}{" "}
      {approve && <Approve people={approve} onClose={() => setApprove(null)} />}{" "}
      {reset && <ResetLink {...reset} onClose={() => setReset(null)} />}{" "}
      {editing && <EditMember member={editing} onClose={() => setEditing(null)} />}{" "}
      {remove && (
        <Confirm
          title={remove.status === "pending" ? "Decline this person?" : "Remove this tester?"}
          label={remove.status === "pending" ? "Decline" : "Remove"}
          success={remove.status === "pending" ? "Declined." : "Removed."}
          description={
            remove.status === "pending"
              ? `${remove.email} will be deleted. They can sign up again.`
              : `${displayName(remove)} loses access. Their account, progress and reports are deleted.`
          }
          onClose={() => setRemove(null)}
          onConfirm={async () => removeMember(remove.id)}
        />
      )}
    </>
  );
}
export function AppTesters({ appId }: { appId: string }) {
  const d = usePortal();
  const [adding, setAdding] = useState(false),
    [invite, setInvite] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [remove, setRemove] = useState<Member | null>(null);
  const a = useAction();
  const current = d.members.filter((m) =>
    d.app_testers.some((at) => at.app_id === appId && at.member_id === m.id),
  );
  const available = d.members.filter(
    (m) => m.status === "active" && !current.some((x) => x.id === m.id),
  );
  return (
    <>
      <div className="section-header">
        <div>
          <h2>Who tests this app</h2>
          <p>New testers get every task. Change that in Tasks.</p>
        </div>
        <Btn onClick={() => setAdding(true)}>
          <Plus size={16} />
          Add testers
        </Btn>
      </div>
      <section className="surface">
        {current.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Tester</th>
                  <th>Day 1</th>
                  <th>Access</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {current.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <strong>{displayName(m)}</strong>
                      <small>{m.email}</small>
                    </td>
                    <td>
                      {formatDay(
                        d.app_testers.find((at) => at.app_id === appId && at.member_id === m.id)
                          ?.joined_on ?? d.today,
                      )}
                    </td>
                    <td>{m.status === "paused" ? "Paused" : "Active"}</td>
                    <td>
                      <Btn variant="ghost" className="danger" onClick={() => setRemove(m)}>
                        Remove from app
                      </Btn>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!current.length && (
          <Empty
            title="No testers on this app yet"
            description="Add people from your list, or invite someone new."
            action="Add testers"
            onAction={() => setAdding(true)}
          />
        )}
      </section>
      {adding && (
        <Modal title="Add testers to this app" onClose={() => setAdding(false)}>
          {available.map((m) => (
            <CheckBox
              key={m.id}
              label={`${m.name ? `${m.name} · ` : ""}${m.email}${m.role === "admin" ? " (you)" : ""}`}
              checked={selected.includes(m.id)}
              onChange={(yes) =>
                setSelected(yes ? [...selected, m.id] : selected.filter((x) => x !== m.id))
              }
            />
          ))}
          {!available.length && (
            <p className="secondary">Everyone you approved is already on this app.</p>
          )}
          <div className="form-actions">
            <Btn
              variant="outline"
              onClick={() => {
                setAdding(false);
                setInvite(true);
              }}
            >
              Invite new testers
            </Btn>
            <Btn
              disabled={a.busy || !selected.length}
              onClick={() =>
                a.run(async () => {
                  await addTesters(d, selected, [appId]);
                  setAdding(false);
                  setSelected([]);
                }, "Testers assigned.")
              }
            >
              {a.busy ? "Adding…" : "Assign selected"}
            </Btn>
          </div>
        </Modal>
      )}
      {invite && (
        <InviteForm app={d.apps.find((x) => x.id === appId)} onClose={() => setInvite(false)} />
      )}{" "}
      {remove && (
        <Confirm
          title="Remove from this app?"
          description={`Remove ${remove.name || remove.email} and their task progress and check-ins from this test. Their reports will remain.`}
          onClose={() => setRemove(null)}
          onConfirm={async () => removeFromApp(appId, remove.id)}
        />
      )}
    </>
  );
}
