import { STORAGE_KEY, PEOPLE, CATEGORIES } from "./constants.js";
import {
  initAssignments,
  initComments,
  initEmailCounts,
  initOooStatus,
  initPlannedOoo,
  defaultBoardPayload,
  applyParsedState,
} from "./boardState.js";
import { awayOn, nextCoordinator } from "./absence.js";
import { supabase, cloudEnabled } from "./supabase.js";

export { cloudEnabled };

const META_ID = "default";

export function assignmentId(person, category) {
  return `${person}-${category}`;
}

function rowsToAssignments(rows) {
  const assignments = initAssignments();
  for (const row of rows || []) {
    if (assignments[row.person] && row.category in assignments[row.person]) {
      assignments[row.person][row.category] = Boolean(row.active);
    }
  }
  return assignments;
}

function getCurrentWorkdayInfo(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Copenhagen",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(now);

  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value])
  );

  return {
    date: `${values.year}-${values.month}-${values.day}`,
    isWeekday:
      values.weekday !== "Sat" &&
      values.weekday !== "Sun",
  };
}

// ------------------------------------------------------------
// Workload-logning
// ------------------------------------------------------------
// Oversættelse fra farve til numerisk niveau, så der kan laves
// statistik på tværs af måneder (1 = grøn, 2 = gul, 3 = rød).
const LEVEL_FROM_COLOR = { "#22c55e": 1, "#f59e0b": 2, "#ef4444": 3 };

// Gemmer en arbejdsdags workload-niveau + email-counts.
// Kaldes fra loadBoard() lige INDEN boardet nulstilles, så
// værdierne hører til den dag der afsluttes - ikke til i dag.
// Fejler aldrig udadtil: en mislykket log må ikke kunne
// blokere, at boardet loader om morgenen.
async function logWorkloadForDate(logDate, color, counts, ooo, planned) {
  if (!supabase || !logDate) return;

  // Log aldrig weekender - der arbejdes ikke
  const day = new Date(`${logDate}T12:00:00`).getDay(); // 0 = søn, 6 = lør
  if (day === 0 || day === 6) return;

  const level = LEVEL_FROM_COLOR[color];
  if (!level) return;

  const emailCounts = counts || {};
  // Kun rigtige kategorier: emailCounts rummer også ticketFiltering-flaget
  const total = CATEGORIES.reduce((sum, cat) => sum + (emailCounts[cat] || 0), 0);

  // Bemanding: alle der hverken er markeret eller planlagt fraværende
  const away = awayOn(logDate, ooo, planned);
  const oooNames = PEOPLE.filter(p => away[p]);

  // Gennem en databasefunktion, fordi de fleste brugere ikke har
  // adgang til selve loggen (se supabase/stats_access.sql)
  const { error } = await supabase.rpc("log_workload", {
    entry: {
      log_date: logDate,
      level,
      email_total: total,
      email_counts: emailCounts,
      staff_available: PEOPLE.length - oooNames.length,
      staff_total: PEOPLE.length,
      ooo_names: oooNames,
    },
  });

  if (error) console.error("Workload log failed:", error);
}

function loadLocal() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return applyParsedState(JSON.parse(stored));
  } catch { /* use defaults */ }
  return applyParsedState(defaultBoardPayload());
}

function saveLocal(payload) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

export async function loadBoard() {
  if (!supabase) return loadLocal();

  const [assignmentsRes, metaRes] = await Promise.all([
    supabase.from("assignments").select("person, category, active"),
    supabase
      .from("board_meta")
      .select("title, comments, email_counts, ooo_status, planned_ooo, workload_color, coordinator, coordinator_date")
      .eq("id", META_ID)
      .maybeSingle(),
  ]);

  if (assignmentsRes.error) throw assignmentsRes.error;
  if (metaRes.error) throw metaRes.error;

  const {
  date: today,
  isWeekday,
} = getCurrentWorkdayInfo();
  const oooStatus = metaRes.data?.ooo_status || {};
  const plannedOoo = { ...initPlannedOoo(), ...(metaRes.data?.planned_ooo || {}) };
  let coordinator = metaRes.data?.coordinator ?? PEOPLE[0];
  let coordinatorDate = metaRes.data?.coordinator_date ?? "";
  let assignments = rowsToAssignments(assignmentsRes.data);
  let emailCounts = { ...initEmailCounts(), ...(metaRes.data?.email_counts || {}) };

  // If the date has changed since last check, rotate coordinator AND reset the board
  if (isWeekday && coordinatorDate !== today) {

    // Gem den afsluttede dags workload + email-counts FØR nulstilling.
    // Skal ligge her: metaRes.data rummer stadig de gamle værdier,
    // og coordinatorDate peger stadig på den dag der afsluttes.
    await logWorkloadForDate(
      coordinatorDate,
      metaRes.data?.workload_color,
      metaRes.data?.email_counts,
      metaRes.data?.ooo_status,
      plannedOoo
    );

    coordinator = nextCoordinator(coordinator, awayOn(today, oooStatus, plannedOoo));
    coordinatorDate = today;

    // Reset all assignments to false
    assignments = initAssignments();
    await Promise.all(
      PEOPLE.flatMap(person =>
        CATEGORIES.map(cat =>
          supabase.from("assignments").upsert({
            id: assignmentId(person, cat),
            person,
            category: cat,
            active: false,
            updated_at: new Date().toISOString(),
          })
        )
      )
    );

    // Reset email counts to 0
    emailCounts = initEmailCounts();

    await supabase.from("board_meta").upsert({
      id: META_ID,
      coordinator,
      coordinator_date: coordinatorDate,
      email_counts: emailCounts,
      updated_at: new Date().toISOString(),
    });
  }

  return {
    assignments,
    title: metaRes.data?.title ?? defaultBoardPayload().title,
    comments: { ...initComments(), ...(metaRes.data?.comments || {}) },
    emailCounts,
    oooStatus,
    plannedOoo,
    workloadColor: metaRes.data?.workload_color ?? "#ef4444",
    coordinator,
  };
}

export async function upsertAssignment(person, category, active) {
  const id = assignmentId(person, category);
  const row = {
    id, person, category, active,
    updated_at: new Date().toISOString(),
  };

  if (!supabase) {
    const state = loadLocal();
    state.assignments[person][category] = active;
    saveLocal(state);
    return;
  }

  const { error } = await supabase.from("assignments").upsert(row);
  if (error) throw error;
}

// Felter i appens state -> kolonner i board_meta
const META_COLUMNS = {
  comments: "comments",
  emailCounts: "email_counts",
  oooStatus: "ooo_status",
  plannedOoo: "planned_ooo",
  workloadColor: "workload_color",
  coordinator: "coordinator",
};

// Gemmer ét ad gangen, så to hurtige klik i samme browser ikke
// læser den samme gamle værdi og overskriver hinanden.
let metaQueue = Promise.resolve();
function enqueueMeta(task) {
  const result = metaQueue.then(task);
  metaQueue = result.catch(() => {});
  return result;
}

async function writeMeta(patch) {
  const row = { id: META_ID, updated_at: new Date().toISOString() };
  for (const [field, value] of Object.entries(patch)) {
    row[META_COLUMNS[field]] = value;
  }
  const { error } = await supabase.from("board_meta").upsert(row);
  if (error) throw error;
}

// Gemmer KUN de felter der er med i patch, fx { coordinator: "Claus" }.
export function saveMeta(patch) {
  return enqueueMeta(async () => {
    if (!supabase) {
      saveLocal({ ...loadLocal(), ...patch });
      return;
    }
    await writeMeta(patch);
  });
}

// Gemmer én værdi i comments, emailCounts, oooStatus eller plannedOoo. Henter den
// nyeste version først, så kollegers ændringer ikke overskrives.
export function saveMetaEntry(field, key, value) {
  return enqueueMeta(async () => {
    if (!supabase) {
      const state = loadLocal();
      saveLocal({ ...state, [field]: { ...state[field], [key]: value } });
      return;
    }
    const column = META_COLUMNS[field];
    const { data, error } = await supabase
      .from("board_meta")
      .select(column)
      .eq("id", META_ID)
      .maybeSingle();
    if (error) throw error;
    await writeMeta({ [field]: { ...(data?.[column] || {}), [key]: value } });
  });
}

export function subscribeBoard({ onAssignmentChange, onMetaChange }) {
  if (!supabase) return () => {};

  const channel = supabase
    .channel("workload-board-realtime")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "assignments" },
      (payload) => {
        const row = payload.new ?? payload.old;
        if (!row?.person || !row?.category) return;
        onAssignmentChange({
          person: row.person,
          category: row.category,
          active: payload.eventType === "DELETE" ? false : Boolean(payload.new?.active),
        });
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "board_meta", filter: `id=eq.${META_ID}` },
      (payload) => {
        const meta = payload.new;
        if (meta) onMetaChange({
          comments: meta.comments,
          emailCounts: meta.email_counts,
          oooStatus: meta.ooo_status,
          plannedOoo: meta.planned_ooo,
          workloadColor: meta.workload_color,
          coordinator: meta.coordinator,
        });
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
