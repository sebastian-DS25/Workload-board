// Regler for fravær og koordinator. Rene funktioner uden database og React.
// Datoer er ISO-tekst (2026-12-24), som kan sammenlignes direkte.
import { PEOPLE, CATEGORIES } from "./constants.js";

const toTime = iso => Date.parse(`${iso}T00:00:00Z`);
const addDays = (iso, days) =>
  new Date(toTime(iso) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

export function todayInCopenhagen(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Copenhagen" }).format(now);
}

export function formatDay(iso, options = { day: "numeric", month: "short" }) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(toTime(iso));
}

export function nextWorkday(iso) {
  let day = addDays(iso, 1);
  while ([0, 6].includes(new Date(toTime(day)).getUTCDay())) day = addDays(day, 1);
  return day;
}

// Den planlagte periode, der dækker datoen, ellers undefined
export function plannedPeriod(planned, person, date) {
  return (planned?.[person] || []).find(period => period.from <= date && date <= period.to);
}

// { Claus: true, ... } ud fra både ✈️-knappen og planlagt fravær
export function awayOn(date, oooStatus, planned) {
  return Object.fromEntries(
    PEOPLE.map(person => [
      person,
      Boolean(oooStatus?.[person] || plannedPeriod(planned, person, date)),
    ])
  );
}

// Næste i rækken, der ikke er fraværende. Er alle væk, beholdes den nuværende.
export function nextCoordinator(current, away) {
  const index = PEOPLE.indexOf(current);
  for (let i = 1; i <= PEOPLE.length; i++) {
    const next = PEOPLE[(index + i) % PEOPLE.length];
    if (!away[next]) return next;
  }
  return current;
}

// Tilføjer en periode, samler dem der overlapper, og fjerner overståede
export function addPeriod(periods, period, today) {
  const sorted = [...(periods || []), period]
    .filter(({ to }) => to >= today)
    .sort((a, b) => a.from.localeCompare(b.from));
  const merged = [];
  for (const { from, to } of sorted) {
    const last = merged[merged.length - 1];
    if (last && from <= addDays(last.to, 1)) {
      if (to > last.to) last.to = to;
    } else {
      merged.push({ from, to });
    }
  }
  return merged;
}

// Indbakker med mails, hvor ingen tilstedeværende er sat på
export function uncoveredInboxes(assignments, emailCounts, away) {
  return CATEGORIES
    .filter(cat => emailCounts[cat] > 0)
    .map(cat => ({
      cat,
      emails: emailCounts[cat],
      assigned: PEOPLE.filter(person => assignments[person]?.[cat]),
    }))
    .filter(({ assigned }) => assigned.every(person => away[person]));
}
