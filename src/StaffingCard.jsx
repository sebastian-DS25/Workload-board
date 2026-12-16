import {
  MIN_DAYS, adviceForToday, countedMornings, resultsByStaffing, staffingAdvice,
} from "./lib/staffing.js";

const people = count => `${count} ${count === 1 ? "person" : "people"}`;
const inboxName = name => (name === "MiddleEast" ? "Middle East" : name);
const fellOn = group => `the pile got smaller on ${group.fell} of ${group.days} mornings`;

// Hvilke indbakker plejer at mangle en person? rows = null, mens der hentes
export default function StaffingCard({ rows, today, error }) {
  return (
    <section className="stats-card staffing">
      <h2>Where is one more person needed?</h2>
      <p className="stats-note">
        Based on whether the pile gets smaller between the 9:00 and 12:15 counts.
        A trend to discuss, not proof: one person can cover several inboxes.
      </p>
      {error && <p role="alert">Could not load the counts.</p>}
      {!error && !rows && <p>Loading…</p>}
      {!error && rows && <Advice rows={rows} today={today} />}
    </section>
  );
}

function Advice({ rows, today }) {
  const mornings = countedMornings(rows).length;
  const advice = staffingAdvice(rows);
  const now = adviceForToday(advice, rows, today);
  const results = resultsByStaffing(rows);

  return (
    <>
      {now.length > 0 && (
        <div className="staffing-today">
          {now.map(item => (
            <p key={item.inbox}>
              <strong>Today:</strong> {inboxName(item.inbox)} has {item.emails} emails
              and {people(item.people)}. That is usually too few.
            </p>
          ))}
        </div>
      )}

      {advice.length > 0 ? (
        <ul className="staffing-list">
          {advice.map(item => (
            <li key={`${item.inbox}-${item.people}`}>
              <h3>{inboxName(item.inbox)}: consider {people(item.people + 1)} from {item.limit} emails</h3>
              <p>With {people(item.people)}, {fellOn(item.now)}</p>
              <p>
                {item.more.days > 0
                  ? `With more, ${fellOn(item.more)}${item.more.days < MIN_DAYS ? " (few days)" : ""}`
                  : "Not tried with more people yet"}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="staffing-empty">
          {mornings < MIN_DAYS
            ? `Collecting data: ${mornings} of at least ${MIN_DAYS} mornings with both counts in this period.`
            : `No inbox stands out after ${mornings} mornings in this period.`}
        </p>
      )}

      {results.length > 0 && (
        <details>
          <summary>Show the numbers behind</summary>
          <div className="stats-table">
            <table>
              <thead>
                <tr><th>Inbox</th><th>People</th><th>Mornings</th><th>Got smaller</th><th>Average 9:00 → 12:15</th></tr>
              </thead>
              <tbody>
                {results.map(row => (
                  <tr key={`${row.inbox}-${row.people}`}>
                    <td>{inboxName(row.inbox)}</td>
                    <td>{row.people}</td>
                    <td>{row.days}</td>
                    <td>{row.fell}</td>
                    <td>{Math.round(row.before)} → {Math.round(row.after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}
