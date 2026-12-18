import { useEffect, useMemo, useState } from "react";
import { loadInboxSnapshots, loadWorkloadLog } from "./lib/statsStorage.js";
import {
  emailTotal, emailsByInbox, filterByDays, groupByPeriod, redShareByStaffing, spreadSummary, summarize,
} from "./lib/stats.js";
import StaffingCard from "./StaffingCard.jsx";
import "./stats.css";

const RANGES = [
  { label: "30 days", days: 30, unit: "week" },
  { label: "90 days", days: 90, unit: "week" },
  { label: "12 months", days: 365, unit: "month" },
  { label: "All", days: null, unit: "month" },
];
const LEVELS = [
  { name: "Green", className: "level-1" },
  { name: "Yellow", className: "level-2" },
  { name: "Red", className: "level-3" },
];

const round = value => (value == null ? "–" : String(Math.round(value * 10) / 10));
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const todayInCopenhagen = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Copenhagen" }).format(new Date());

// Runde aksetal: 0 til et pænt tal over maksimum
function axisTicks(max) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]
    .find(candidate => max / candidate <= 4) || Math.ceil(max / 4);
  const top = Math.max(step, Math.ceil(max / step) * step);
  return Array.from({ length: top / step + 1 }, (_, i) => i * step);
}

function Card({ title, note, children }) {
  return (
    <section className="stats-card">
      <h2>{title}</h2>
      {note && <p className="stats-note">{note}</p>}
      {children}
    </section>
  );
}

function Tile({ label, value, note }) {
  return (
    <div className="stats-card stats-tile">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

// columns: [{ key, label, tip, total, segments: [{ className, value }] }]
function ColumnChart({ columns, label }) {
  const ticks = axisTicks(Math.max(...columns.map(column => column.total), 0));
  const top = ticks[ticks.length - 1];
  // Højst 6 datoer på aksen, så de ikke løber sammen
  const labelEvery = Math.ceil(columns.length / 6);

  return (
    <div className="stats-columns" role="group" aria-label={label}>
      {ticks.map(tick => (
        <div key={tick} className="stats-gridline" style={{ "--at": tick / top }}>
          <span>{tick}</span>
        </div>
      ))}
      <div className="stats-plot">
        {columns.map((column, index) => (
          <div key={column.key} className="stats-column" tabIndex={0} aria-label={column.tip.join(", ")}>
            <div className="stats-stack" style={{ height: `${(100 * column.total) / top}%` }}>
              {column.segments.filter(segment => segment.value > 0).map(segment => (
                <div key={segment.className} className={segment.className} style={{ flexGrow: segment.value }} />
              ))}
            </div>
            {index % labelEvery === 0 && <span className="stats-x">{column.label}</span>}
            <div className={`stats-tip ${index >= columns.length / 2 ? "left" : ""}`} aria-hidden="true">
              {column.tip.map((line, i) => (i ? <div key={line}>{line}</div> : <b key={line}>{line}</b>))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// rows: [{ key, label, note, value, display }]
function BarChart({ rows, max }) {
  return (
    <div className="stats-bars">
      {rows.map(row => (
        <div key={row.key} className="stats-bar-row">
          <span>{row.label}{row.note && <small>{row.note}</small>}</span>
          <div>
            <div className="stats-bar" style={{ width: max ? `${(85 * row.value) / max}%` : 0 }} />
            <span>{row.display}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function StatsPage({ darkMode, onBack }) {
  const [log, setLog] = useState(null);
  const [error, setError] = useState(false);
  const [snapshots, setSnapshots] = useState(null);
  const [snapshotError, setSnapshotError] = useState(false);
  const [range, setRange] = useState(RANGES[1]);

  useEffect(() => {
    let cancelled = false;
    loadWorkloadLog()
      .then(rows => { if (!cancelled) setLog(rows); })
      .catch(err => {
        console.error(err);
        if (!cancelled) setError(true);
      });
    // For sig selv, så en fejl her ikke skjuler resten af siden
    loadInboxSnapshots()
      .then(rows => { if (!cancelled) setSnapshots(rows); })
      .catch(err => {
        console.error(err);
        if (!cancelled) setSnapshotError(true);
      });
    return () => { cancelled = true; };
  }, []);

  const data = useMemo(() => {
    if (!log) return null;
    const rows = filterByDays(log, range.days, todayInCopenhagen());
    return {
      rows,
      summary: summarize(rows),
      periods: groupByPeriod(rows, range.unit),
      inboxes: emailsByInbox(rows),
      staffing: redShareByStaffing(rows),
    };
  }, [log, range]);

  const today = todayInCopenhagen();

  return (
    <main className={`stats-page ${darkMode ? "dark" : "light"}`}>
      <header className="stats-header">
        <h1>Workload statistics</h1>
        <button type="button" onClick={onBack}>← Back to board</button>
      </header>

      <div className="stats-ranges" role="group" aria-label="Period">
        {RANGES.map(option => (
          <button
            key={option.label}
            type="button"
            aria-pressed={option === range}
            onClick={() => setRange(option)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <StaffingCard
        rows={snapshots && filterByDays(snapshots, range.days, today)}
        today={today}
        error={snapshotError}
      />
      <SpreadCard rows={snapshots && filterByDays(snapshots, range.days, today)} />

      {error && <p role="alert">Could not load the statistics. Go back and try again.</p>}
      {!error && !data && <p>Loading…</p>}
      {data && data.rows.length === 0 && <p>No days have been logged in this period.</p>}
      {data && data.rows.length > 0 && <Charts {...data} unit={range.unit} />}
    </main>
  );
}

function Charts({ rows, summary, periods, inboxes, staffing, unit }) {
  const redShare = Math.round((100 * summary.redDays) / summary.days);
  return (
    <>
      <div className="stats-tiles">
        <Tile label="Red days" value={`${redShare}%`} note={`${summary.redDays} of ${plural(summary.days, "logged day")}`} />
        <Tile label="Emails per day" value={round(summary.avgEmails)} note={`Average of ${plural(summary.countedDays, "day")} with a count`} />
        <Tile
          label="Available staff"
          value={round(summary.avgStaff)}
          note={summary.staffTotal ? `Average, out of ${summary.staffTotal}` : "Not logged in this period"}
        />
        <Tile label="Days logged" value={summary.days} note={`of ${plural(summary.weekdays, "weekday")}, holidays included`} />
      </div>

      <div className="stats-grid">
        <Card title={`Workload per ${unit}`} note="Number of days at each level">
          <ul className="stats-legend">
            {LEVELS.map(level => <li key={level.name}><i className={level.className} />{level.name}</li>)}
          </ul>
          <ColumnChart
            label={`Workload per ${unit}`}
            columns={periods.map(period => ({
              key: period.key,
              label: period.label,
              total: period.days,
              segments: LEVELS.map((level, i) => ({ className: level.className, value: period.levels[i] })),
              tip: [period.title, ...LEVELS.map((level, i) => `${level.name}: ${plural(period.levels[i], "day")}`)],
            }))}
          />
        </Card>

        <Card title={`Emails per day, by ${unit}`} note="Average of the last count each day, not emails received">
          <ColumnChart
            label={`Emails per day, by ${unit}`}
            columns={periods.map(period => ({
              key: period.key,
              label: period.label,
              total: period.avgEmails || 0,
              segments: [{ className: "series", value: period.avgEmails || 0 }],
              tip: [period.title, period.avgEmails == null ? "No emails counted" : `${round(period.avgEmails)} emails per day`],
            }))}
          />
        </Card>

        <Card title="Emails per inbox" note="Average per day">
          <BarChart
            max={Math.max(...inboxes.map(inbox => inbox.value))}
            rows={inboxes.map(inbox => ({
              key: inbox.name, label: inbox.name, value: inbox.value, display: round(inbox.value),
            }))}
          />
        </Card>

        <Card title="Red days by staffing" note="Share of days that were red. Be careful with rows based on few days">
          {staffing.length === 0 ? <p>Staffing was not logged in this period.</p> : (
            <BarChart
              max={100}
              rows={staffing.map(group => ({
                key: group.staff,
                label: `${group.staff} available`,
                note: plural(group.days, "day"),
                value: group.share,
                display: `${Math.round(group.share)}%`,
              }))}
            />
          )}
        </Card>
      </div>

      <details className="stats-card">
        <summary>Show all days as a table</summary>
        <div className="stats-table">
          <table>
            <thead><tr><th>Date</th><th>Workload</th><th>Emails</th><th>Available staff</th></tr></thead>
            <tbody>
              {[...rows].reverse().map(row => (
                <tr key={row.log_date}>
                  <td>{row.log_date}</td>
                  <td>{LEVELS[row.level - 1]?.name}</td>
                  <td>{emailTotal(row)}</td>
                  <td>{row.staff_available == null ? "–" : `${row.staff_available} of ${row.staff_total}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

const prettyInbox = name => name.replace(/([a-z])([A-Z])/g, "$1 $2");
const bySlot = (slots, field) =>
  `9:00: ${round(slots.morning[field])} · 12:15: ${round(slots.midday[field])}`;

function SpreadCard({ rows }) {
  if (!rows) return null;
  const s = spreadSummary(rows);
  return (
    <Card
      title="How spread out are we?"
      note="Based on the ticks on the board at the 9:00 and 12:15 counts. Counts only, no names. A tick shows where someone is assigned, not what they actually work on. Own is not counted as an inbox."
    >
      {s.counts === 0 ? (
        <p>No counts with this information yet. Collected from 18 Dec 2026.</p>
      ) : (
        <>
          <p className="stats-note">Based on {plural(s.counts, "count")} since {s.since}.</p>
          <div className="stats-tiles">
            <Tile label="Inboxes per person" value={round(s.avgInboxes)} note={bySlot(s.slots, "avgInboxes")} />
            <Tile label="In Own" value={`${round(s.own)} of ${round(s.people)}`} note={bySlot(s.slots, "own")} />
            <Tile label="Own + an inbox" value={`${round(s.ownAndInbox)} of ${round(s.people)}`} note={bySlot(s.slots, "ownAndInbox")} />
          </div>

          <h3>How many inboxes does each person have?</h3>
          <p className="stats-note">Average number of people per count</p>
          <BarChart
            max={Math.max(...s.perPerson.map(row => row.value), 0)}
            rows={s.perPerson.map(row => ({
              key: row.key,
              label: `${row.key} ${row.key === "1" ? "inbox" : "inboxes"}`,
              value: row.value,
              display: `${round(row.value)} ${row.value === 1 ? "person" : "people"}`,
            }))}
          />

          <h3>How spread out are the people on each inbox?</h3>
          <p className="stats-note">Higher number = the people on this inbox are also on other inboxes</p>
          <BarChart
            max={Math.max(...s.byInbox.map(row => row.value), 0)}
            rows={s.byInbox.map(row => ({
              key: row.name,
              label: prettyInbox(row.name),
              value: row.value,
              display: `${round(row.value)} inboxes each`,
            }))}
          />
        </>
      )}
    </Card>
  );
}