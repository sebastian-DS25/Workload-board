// Beregninger til statistiksiden. Rene funktioner uden database og React.
import { CATEGORIES } from "./constants.js";

const DAY = 24 * 60 * 60 * 1000;
const toTime = iso => Date.parse(`${iso}T00:00:00Z`);
const toIso = time => new Date(time).toISOString().slice(0, 10);
const average = values =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

// Summen af de rigtige indbakker. Ældre rækkers email_total kan være
// 1 for høj, fordi Ticket Filtering-flaget blev talt med.
export function emailTotal(row) {
  const counts = row.email_counts || {};
  if (!CATEGORIES.some(cat => cat in counts)) return row.email_total || 0;
  return CATEGORIES.reduce((sum, cat) => sum + (Number(counts[cat]) || 0), 0);
}

// days = null giver alt. "today" er en ISO-dato.
export function filterByDays(rows, days, today) {
  if (!days) return rows;
  const from = toTime(today) - days * DAY;
  return rows.filter(row => toTime(row.log_date) >= from);
}

function weekdaysBetween(fromIso, toIsoDate) {
  let count = 0;
  for (let time = toTime(fromIso); time <= toTime(toIsoDate); time += DAY) {
    const day = new Date(time).getUTCDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}

export function summarize(rows) {
  // 0 mails betyder normalt, at ingen nåede at tælle den dag
  const counted = rows.map(emailTotal).filter(total => total > 0);
  const staffed = rows.filter(row => row.staff_available != null);
  return {
    days: rows.length,
    weekdays: rows.length
      ? weekdaysBetween(rows[0].log_date, rows[rows.length - 1].log_date)
      : 0,
    redDays: rows.filter(row => row.level === 3).length,
    avgEmails: average(counted),
    countedDays: counted.length,
    avgStaff: average(staffed.map(row => row.staff_available)),
    staffTotal: staffed.length ? staffed[staffed.length - 1].staff_total : null,
  };
}

function weekStart(iso) {
  const time = toTime(iso);
  const sinceMonday = (new Date(time).getUTCDay() + 6) % 7;
  return toIso(time - sinceMonday * DAY);
}

function formatDate(iso, options) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(toTime(iso));
}

// Grupperer pr. uge eller måned. Perioder uden data tages med som tomme.
export function groupByPeriod(rows, unit) {
  if (!rows.length) return [];
  const keyOf = iso => (unit === "week" ? weekStart(iso) : `${iso.slice(0, 7)}-01`);
  const nextKey = key => {
    if (unit === "week") return toIso(toTime(key) + 7 * DAY);
    const [year, month] = key.split("-").map(Number);
    return toIso(Date.UTC(year, month, 1));
  };

  const groups = new Map();
  const last = keyOf(rows[rows.length - 1].log_date);
  for (let key = keyOf(rows[0].log_date); key <= last; key = nextKey(key)) groups.set(key, []);
  for (const row of rows) groups.get(keyOf(row.log_date)).push(row);

  return [...groups].map(([key, group]) => ({
    key,
    label: unit === "week"
      ? formatDate(key, { day: "numeric", month: "short" })
      : formatDate(key, { month: "short", year: "2-digit" }),
    title: unit === "week"
      ? `Week of ${formatDate(key, { day: "numeric", month: "long", year: "numeric" })}`
      : formatDate(key, { month: "long", year: "numeric" }),
    days: group.length,
    levels: [1, 2, 3].map(level => group.filter(row => row.level === level).length),
    avgEmails: average(group.map(emailTotal).filter(total => total > 0)),
  }));
}

// Gennemsnit pr. indbakke på de dage, hvor der er talt mails
export function emailsByInbox(rows) {
  const counted = rows.filter(row => emailTotal(row) > 0 && row.email_counts);
  return CATEGORIES
    .map(cat => ({
      name: cat,
      value: average(counted.map(row => Number(row.email_counts[cat]) || 0)) || 0,
    }))
    .sort((a, b) => b.value - a.value);
}

// Hvor stor en andel af dagene er røde ved en given bemanding?
export function redShareByStaffing(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.staff_available == null) continue;
    const group = groups.get(row.staff_available) || { days: 0, red: 0 };
    group.days++;
    if (row.level === 3) group.red++;
    groups.set(row.staff_available, group);
  }
  return [...groups]
    .sort(([a], [b]) => b - a)
    .map(([staff, { days, red }]) => ({ staff, days, red, share: (100 * red) / days }));
}

// Hvor spredt er holdet? Ud fra optællingernes fordeling (uden navne).
export function spreadSummary(rows) {
  const withSpread = rows.filter(row => row.spread && row.spread.people > 0);
  const avgOf = (list, pick) => average(list.map(pick).map(Number).filter(v => !Number.isNaN(v)));
  const figures = list => ({
    avgInboxes: avgOf(list, row => row.spread.avgInboxes),
    people: avgOf(list, row => row.spread.people),
    own: avgOf(list, row => row.spread.own),
    ownAndInbox: avgOf(list, row => row.spread.ownAndInbox),
  });
  const inboxNames = [...new Set(withSpread.flatMap(row => Object.keys(row.spread.spreadByInbox || {})))];

  return {
    counts: withSpread.length,
    since: withSpread[0]?.log_date ?? null,
    ...figures(withSpread),
    slots: {
      morning: figures(withSpread.filter(row => row.slot === "morning")),
      midday: figures(withSpread.filter(row => row.slot === "midday")),
    },
    perPerson: ["0", "1", "2", "3+"].map(key => ({
      key,
      value: avgOf(withSpread, row => row.spread.inboxesPerPerson?.[key] ?? 0) || 0,
    })),
    byInbox: inboxNames
      .map(name => ({
        name,
        value: average(withSpread
          .map(row => row.spread.spreadByInbox?.[name])
          .filter(v => v != null)
          .map(Number)) || 0,
      }))
      .sort((a, b) => b.value - a.value),
  };
}
