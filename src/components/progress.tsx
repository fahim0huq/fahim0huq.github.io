import {
  addDay,
  daysDone,
  displayName,
  formatDay,
  siteUrl,
  type App,
  type PortalData,
} from "@/lib/portal";
import { usePortal } from "./auth";
import { Copy, Empty } from "./portal-ui";

/** One test day for one tester: what to draw and how to say it out loud. */
function cell(d: PortalData, appId: string, memberId: string, date: string) {
  const hit = d.checkins.find(
    (c) => c.app_id === appId && c.member_id === memberId && c.day === date,
  );
  const state = hit
    ? hit.source === "app"
      ? "checked confirmed"
      : "checked"
    : date > d.today
      ? "future"
      : date === d.today
        ? "waiting"
        : "missed";
  const label = hit
    ? hit.source === "app"
      ? "checked in, confirmed by the app"
      : "checked in"
    : date > d.today
      ? "still to come"
      : date === d.today
        ? "not yet today"
        : "missed";
  return { className: `day-cell ${state}${date === d.today ? " today" : ""}`, label };
}

export function DayStrip({ app, memberId }: { app: App; memberId: string }) {
  const d = usePortal();
  const joined = d.app_testers.find(
    (x) => x.app_id === app.id && x.member_id === memberId,
  )?.joined_on;
  if (!joined) return null;
  const days = daysDone(d, app.id, memberId);
  return (
    <div className="day-strip-wrap">
      <p>
        <strong>{Math.min(days, app.target_days)}</strong> of {app.target_days} days
      </p>
      <div className="day-strip" role="img" aria-label={`${days} of ${app.target_days} days done`}>
        {Array.from({ length: app.target_days }, (_, i) => {
          const date = addDay(joined, i);
          const c = cell(d, app.id, memberId, date);
          return (
            <span
              key={date}
              className={c.className}
              title={`Day ${i + 1}, ${formatDay(date)}: ${c.label}`}
            />
          );
        })}
      </div>
    </div>
  );
}

export function ProgressGrid({ app }: { app: App }) {
  const d = usePortal();
  const member = (id: string) => d.members.find((m) => m.id === id);
  const rows = d.app_testers.filter((at) => at.app_id === app.id);
  const joined = rows.filter((at) => {
    const m = member(at.member_id);
    return m?.joined_at && m.status === "active";
  });
  const openedToday = (id: string) =>
    d.checkins.some((c) => c.app_id === app.id && c.member_id === id && c.day === d.today);
  const missing = joined.filter((at) => !openedToday(at.member_id));
  const names = missing.map((at) => displayName(member(at.member_id)));
  const finished = rows.filter((at) => daysDone(d, app.id, at.member_id) >= app.target_days).length;
  const reminder = `Hi ${names.join(", ")}! Please open ${app.name} today to keep the test going. Your task list is here: ${siteUrl()}\n\nThank you!`;

  if (!rows.length)
    return (
      <section className="surface">
        <Empty
          title="No testers on this app yet"
          description="Add people in the Testers tab. Each one gets a row here, one square per day."
        />
      </section>
    );

  return (
    <>
      <div className="section-header">
        <div>
          <h2>
            {joined.length
              ? `${joined.length - missing.length} of ${joined.length} testers opened the app today`
              : "Waiting for testers to sign in"}
          </h2>
          <p>
            {missing.length > 0 && `Not yet: ${names.join(", ")}. `}
            {finished} of {app.target_testers} testers have finished {app.target_days} days.
          </p>
        </div>
        {missing.length > 0 && <Copy text={reminder} label="Copy reminder" />}
      </div>
      <section className="surface">
        <div className="table-scroll">
          <table className="progress-table">
            <thead>
              <tr>
                <th className="sticky-col">Tester</th>
                {Array.from({ length: app.target_days }, (_, i) => (
                  <th key={i} className="day-head">
                    {i + 1}
                  </th>
                ))}
                <th className="count">Days</th>
                <th className="count">Tasks</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((at) => {
                const m = member(at.member_id);
                const mine = d.assignments.filter(
                  (ta) =>
                    ta.member_id === at.member_id &&
                    d.tasks.some((t) => t.app_id === app.id && t.id === ta.task_id),
                );
                const note =
                  m?.status === "paused" ? "Paused" : m?.joined_at ? "" : "Hasn't signed in yet";
                return (
                  <tr key={at.member_id}>
                    <th scope="row" className="sticky-col">
                      <strong>{displayName(m)}</strong>
                      {note && <small>{note}</small>}
                    </th>
                    {Array.from({ length: app.target_days }, (_, i) => {
                      const date = addDay(at.joined_on, i);
                      const c = cell(d, app.id, at.member_id, date);
                      return (
                        <td key={date} className="day-td">
                          <span
                            className={c.className}
                            role="img"
                            aria-label={`Day ${i + 1}: ${c.label}`}
                            title={`${displayName(m)}, day ${i + 1} (${formatDay(date)}): ${c.label}`}
                          />
                        </td>
                      );
                    })}
                    <td className="count">
                      {daysDone(d, app.id, at.member_id)}
                      <span className="secondary">/{app.target_days}</span>
                    </td>
                    <td className="count">
                      {mine.filter((x) => x.status === "done").length}
                      <span className="secondary">/{mine.length}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ul className="grid-legend">
          <li>
            <i className="day-cell checked" />
            Opened
          </li>
          <li>
            <i className="day-cell checked confirmed" />
            Confirmed by the app
          </li>
          <li>
            <i className="day-cell missed" />
            Missed
          </li>
          <li>
            <i className="day-cell waiting today" />
            Today
          </li>
        </ul>
      </section>
    </>
  );
}
