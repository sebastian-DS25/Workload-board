// Bemandingsforslag til statistiksiden. Rene funktioner.
//
// Spørgsmålet er ikke, hvor mange mails der er, men om bunken falder fra
// optællingen kl. 9 til optællingen kl. 12:15 med de personer, der er på.
import { CATEGORIES } from "./constants.js";

export const MIN_DAYS = 5;   // færre sammenlignelige dage giver intet forslag
const MIN_EMAILS = 5;        // små bunker behøver ikke falde
const TOO_FEW = 1 / 3;       // faldt bunken højst så ofte, var der for få på

const countOf = (row, inbox) => Number(row.email_counts?.[inbox]) || 0;
const peopleOn = (row, inbox) => Number(row.staffing?.[inbox]) || 0;

function byDate(rows) {
  const days = new Map();
  for (const row of rows) {
    days.set(row.log_date, { ...days.get(row.log_date), [row.slot]: row });
  }
  return days;
}

// Formiddage, hvor der blev talt mails til begge møder
export function countedMornings(rows) {
  return [...byDate(rows).values()].filter(day => day.morning?.counted && day.midday?.counted);
}

const inboxDays = (mornings, inbox) => mornings.map(({ morning, midday }) => ({
  people: peopleOn(morning, inbox),
  before: countOf(morning, inbox),
  after: countOf(midday, inbox),
}));

function result(days) {
  const sum = key => days.reduce((total, day) => total + day[key], 0);
  return {
    days: days.length,
    fell: days.filter(day => day.after < day.before).length,
    before: days.length ? sum("before") / days.length : null,
    after: days.length ? sum("after") / days.length : null,
  };
}
const fallRate = group => group.fell / group.days;

// Én række pr. indbakke og antal personer: tallene bag forslagene
export function resultsByStaffing(rows) {
  const mornings = countedMornings(rows);
  return CATEGORIES.flatMap(inbox => {
    const days = inboxDays(mornings, inbox).filter(day => day.before > 0);
    return [...new Set(days.map(day => day.people))]
      .sort((a, b) => a - b)
      .map(people => ({ inbox, people, ...result(days.filter(day => day.people === people)) }));
  });
}

// Fra hvor mange mails plejer "people" personer at være for få?
// Vælger den laveste grænse, hvor bunken sjældent faldt. Har flere
// personer ikke klaret det bedre, foreslås der ikke flere.
export function staffingAdvice(rows) {
  const mornings = countedMornings(rows);
  return CATEGORIES.flatMap(inbox => {
    const days = inboxDays(mornings, inbox)
      .filter(day => day.people > 0 && day.before >= MIN_EMAILS);

    return [...new Set(days.map(day => day.people))].sort((a, b) => a - b).flatMap(people => {
      const same = days.filter(day => day.people === people);
      const limits = [...new Set(same.map(day => day.before))].sort((a, b) => a - b);
      for (const limit of limits) {
        const now = result(same.filter(day => day.before >= limit));
        if (now.days < MIN_DAYS) break;
        if (fallRate(now) > TOO_FEW) continue;
        const more = result(days.filter(day => day.people > people && day.before >= limit));
        if (more.days >= MIN_DAYS && fallRate(more) <= fallRate(now)) continue;
        return [{ inbox, people, limit, now, more }];
      }
      return [];
    });
  });
}

// Forslag, der passer på i dag, indtil der er talt igen til middag
export function adviceForToday(advice, rows, today) {
  const { morning, midday } = byDate(rows).get(today) || {};
  if (!morning?.counted || midday?.counted) return [];
  return advice
    .map(item => ({ ...item, emails: countOf(morning, item.inbox) }))
    .filter(item =>
      item.emails >= item.limit && peopleOn(midday || morning, item.inbox) === item.people);
}
