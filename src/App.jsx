import { useState, useEffect, useRef, useCallback } from "react";
import { PEOPLE, CATEGORIES, CATEGORY_COLORS } from "./lib/constants.js";
import { initAssignments, initComments, initEmailCounts, initOooStatus, initPlannedOoo } from "./lib/boardState.js";
import { getAccessMode } from "./lib/access.js";
import {
  loadBoard,
  upsertAssignment,
  saveMeta,
  saveMetaEntry,
  subscribeBoard,
} from "./lib/boardStorage.js";
import { canViewStats } from "./lib/statsStorage.js";
import {
  addPeriod, awayOn, formatDay, nextCoordinator, nextWorkday, plannedPeriod,
  todayInCopenhagen, uncoveredInboxes,
} from "./lib/absence.js";
import AbsenceDialog from "./AbsenceDialog.jsx";
import CommentField from "./CommentField.jsx";
import StatsPage from "./StatsPage.jsx";
import "./board.css";

// "MiddleEast" -> "Middle East", så navnet kan brydes pænt
const categoryLabel = cat => cat.replace(/([a-z])([A-Z])/, "$1 $2");

export default function App() {
  const { canEdit } = getAccessMode();
  const [assignments, setAssignments] = useState(null);
  const [comments, setComments] = useState(null);
  const [emailCounts, setEmailCounts] = useState({});
  const [oooStatus, setOooStatus] = useState({});
  const [plannedOoo, setPlannedOoo] = useState({});
  // null = lukket, ellers { person } med den person, der er valgt på forhånd
  const [absenceDialog, setAbsenceDialog] = useState(null);
  const [coordinator, setCoordinator] = useState(PEOPLE[0]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [hoveredCell, setHoveredCell] = useState(null);
  const [toast, setToast] = useState(null);
  const [workloadColor, setWorkloadColor] = useState("#ef4444");
  const [darkMode, setDarkMode] = useState(true);
  const [statsAllowed, setStatsAllowed] = useState(false);
  const [showStats, setShowStats] = useState(false);
  // Lokale ændringer, som data udefra ikke må overskrive:
  // felter under redigering og ændringer, der er ved at blive gemt.
  const editingRef = useRef(new Set());
  const pendingRef = useRef(new Map());
  const changeCountRef = useRef(0);

  const t = darkMode ? {
    pageBg: "linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)",
    tableBg: "#1e293b",
    tableHeader: "#0f172a",
    border: "#334155",
    borderLight: "#1e293b",
    text: "#e2e8f0",
    textMuted: "#64748b",
    textFaint: "#475569",
    textDim: "#334155",
    inputBg: "transparent",
    inputColor: "#94a3b8",
    cellHover: "#1e293b",
    dotInactive: "#334155",
    dotHover: "#475569",
    commentBg: "#0f172a",
    toastBg: "#22c55e",
    badgeBg: "#1e293b",
    badgeText: "#94a3b8",
    footerText: "#475569",
    warningBg: "#fef3c720",
    warningBorder: "#f59e0b40",
    warningText: "#fbbf24",
    toggleBg: "#334155",
    toggleText: "#94a3b8",
  } : {
    pageBg: "linear-gradient(135deg, #f1f5f9 0%, #ffffff 50%, #f1f5f9 100%)",
    tableBg: "#ffffff",
    tableHeader: "#f8fafc",
    border: "#cbd5e1",
    borderLight: "#e2e8f0",
    text: "#0f172a",
    textMuted: "#334155",
    textFaint: "#64748b",
    textDim: "#cbd5e1",
    inputBg: "#f8fafc",
    inputColor: "#0f172a",
    cellHover: "#f1f5f9",
    dotInactive: "#cbd5e1",
    dotHover: "#94a3b8",
    commentBg: "#f8fafc",
    toastBg: "#22c55e",
    badgeBg: "#f1f5f9",
    badgeText: "#334155",
    footerText: "#64748b",
    warningBg: "#fef9c3",
    warningBorder: "#fde047",
    warningText: "#854d0e",
    toggleBg: "#e2e8f0",
    toggleText: "#334155",
  };

  const isLocal = useCallback(
    key => editingRef.current.has(key) || pendingRef.current.has(key),
    []
  );

  const applyMeta = useCallback((meta) => {
    // Behold den lokale værdi for de nøgler, brugeren er ved at ændre
    const localKeys = new Set([...editingRef.current, ...pendingRef.current.keys()]);
    const merge = (field, defaults, incoming) => prev => {
      const next = { ...defaults, ...incoming };
      for (const key of Object.keys(prev || {})) {
        if (localKeys.has(`${field}:${key}`)) next[key] = prev[key];
      }
      return next;
    };
    if (meta.comments) setComments(merge("comments", initComments(), meta.comments));
    if (meta.emailCounts) setEmailCounts(merge("emailCounts", initEmailCounts(), meta.emailCounts));
    if (meta.oooStatus) setOooStatus(merge("oooStatus", initOooStatus(), meta.oooStatus));
    if (meta.plannedOoo) setPlannedOoo(merge("plannedOoo", initPlannedOoo(), meta.plannedOoo));
    if (meta.workloadColor && !isLocal("workloadColor")) setWorkloadColor(meta.workloadColor);
    if (meta.coordinator && !isLocal("coordinator")) setCoordinator(meta.coordinator);
  }, [isLocal]);

  useEffect(() => {
    let cancelled = false;
    let ready = false;
    let timer;
    let unsubscribe = () => {};

    async function refresh() {
      const changesBefore = changeCountRef.current;
      try {
        const state = await loadBoard();
        if (cancelled) return;
        // Er der ændret noget imens, kan svaret være forældet. Vent til næste gang.
        if (!ready || (changesBefore === changeCountRef.current && pendingRef.current.size === 0)) {
          setAssignments(state.assignments);
          applyMeta(state);
        }
        if (!ready) {
          ready = true;
          setLoadError(null);
          setLoaded(true);
          unsubscribe = subscribeBoard({
            onAssignmentChange: ({ person, category, active }) => {
              if (isLocal(`cell:${person}-${category}`)) return;
              setAssignments(prev => ({
                ...prev,
                [person]: { ...prev[person], [category]: active },
              }));
            },
            onMetaChange: applyMeta,
          });
        }
      } catch (err) {
        console.error(err);
        if (cancelled) return;
        // Vis aldrig et tomt board: det ville kunne gemmes oven i det rigtige
        if (!ready) setLoadError("Could not load the shared board. Retrying automatically…");
      }
      timer = setTimeout(refresh, ready ? 5 * 60 * 1000 : 15 * 1000);
    }
    refresh();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [applyMeta, isLocal]);

  useEffect(() => {
    canViewStats().then(setStatsAllowed);
  }, []);

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  }

  // Kører en lagring og beskytter nøglen mod data udefra imens.
  // Returnerer true, hvis det lykkedes.
  async function persist(key, save) {
    const pending = pendingRef.current;
    changeCountRef.current += 1;
    pending.set(key, (pending.get(key) || 0) + 1);
    try {
      await save();
      return true;
    } catch (err) {
      console.error(err);
      showToast("Save failed — try again");
      return false;
    } finally {
      const left = pending.get(key) - 1;
      if (left > 0) pending.set(key, left);
      else pending.delete(key);
    }
  }

  async function toggle(person, cat) {
    if (!canEdit) return;
    const active = !assignments[person][cat];
    const setCell = value => setAssignments(prev => ({
      ...prev,
      [person]: { ...prev[person], [cat]: value },
    }));
    setCell(active);
    const ok = await persist(`cell:${person}-${cat}`, () => upsertAssignment(person, cat, active));
    if (!ok) setCell(!active);
  }

  function updateComment(person, text) {
    if (!canEdit) return;
    editingRef.current.add(`comments:${person}`);
    setComments(prev => ({ ...prev, [person]: text }));
  }

  function updateEmailCount(cat, value) {
    if (!canEdit) return;
    editingRef.current.add(`emailCounts:${cat}`);
    const num = Math.max(0, parseInt(value) || 0);
    setEmailCounts(prev => ({ ...prev, [cat]: num }));
  }

  // Gemmer et tekst- eller talfelt, når man forlader det, hvis det er ændret.
  // Fejler det, beholdes teksten, og der prøves igen næste gang feltet forlades.
  async function saveField(field, key, value) {
    const id = `${field}:${key}`;
    if (!canEdit || !editingRef.current.has(id)) return;
    editingRef.current.delete(id);
    const ok = await persist(id, () => saveMetaEntry(field, key, value));
    if (!ok) editingRef.current.add(id);
    else if (field === "comments") showToast("Saved ✓");
  }

  const today = todayInCopenhagen();
  const away = awayOn(today, oooStatus, plannedOoo);

  async function toggleOoo(person) {
    if (!canEdit) return;
    // Planlagt fravær slås til og fra af datoerne, så ret dem i stedet
    if (!oooStatus[person] && away[person]) {
      setAbsenceDialog({ person });
      return;
    }
    const before = Boolean(oooStatus[person]);
    setOooStatus(prev => ({ ...prev, [person]: !before }));
    const ok = await persist(`oooStatus:${person}`, () => saveMetaEntry("oooStatus", person, !before));
    if (!ok) setOooStatus(prev => ({ ...prev, [person]: before }));
  }

  async function savePlanned(person, periods) {
    if (!canEdit) return false;
    const before = plannedOoo[person] || [];
    setPlannedOoo(prev => ({ ...prev, [person]: periods }));
    const ok = await persist(`plannedOoo:${person}`, () => saveMetaEntry("plannedOoo", person, periods));
    if (!ok) setPlannedOoo(prev => ({ ...prev, [person]: before }));
    return ok;
  }

  async function cycleWorkload() {
    if (!canEdit) return;
    const before = workloadColor;
    const next = before === "#22c55e" ? "#f59e0b" : before === "#f59e0b" ? "#ef4444" : "#22c55e";
    setWorkloadColor(next);
    const ok = await persist("workloadColor", () => saveMeta({ workloadColor: next }));
    if (!ok) setWorkloadColor(before);
  }

  // Ticket Filtering: gemmes som et ekstra felt i emailCounts, så alle ser det samme.
  // Når boardet nulstilles om morgenen, nulstilles emailCounts, og knappen bliver rød igen.
  async function toggleTicketFiltering() {
    if (!canEdit) return;
    const before = emailCounts.ticketFiltering === 1 ? 1 : 0;
    const next = before ? 0 : 1;
    setEmailCounts(prev => ({ ...prev, ticketFiltering: next }));
    const ok = await persist("emailCounts:ticketFiltering", () => saveMetaEntry("emailCounts", "ticketFiltering", next));
    if (!ok) setEmailCounts(prev => ({ ...prev, ticketFiltering: before }));
  }

  async function passCoordinator() {
    if (!canEdit) return;
    const before = coordinator;
    const next = nextCoordinator(before, away);
    if (away[next]) {
      showToast("Everyone is OOO!");
      return;
    }
    setCoordinator(next);
    const ok = await persist("coordinator", () => saveMeta({ coordinator: next }));
    if (ok) showToast(`⭐ Coordinator passed to ${next}`);
    else setCoordinator(before);
  }

  async function resetBoard() {
    if (!canEdit) return;
    if (!window.confirm("Reset all assignments and email counts? Comments and OOO status will be kept.")) return;
    const ok = await persist("reset", async () => {
      await Promise.all(PEOPLE.flatMap(person => CATEGORIES.map(cat => upsertAssignment(person, cat, false))));
      await saveMeta({ emailCounts: initEmailCounts() });
    });
    if (!ok) return;
    setAssignments(initAssignments());
    setEmailCounts(initEmailCounts());
    showToast("Board reset ✓");
  }

  function getColumnCount(cat) {
    return PEOPLE.filter(p => assignments?.[p]?.[cat] && !away[p]).length;
  }

  function getRowCount(person) {
    return CATEGORIES.filter(c => assignments?.[person]?.[c]).length;
  }

  if (!loaded) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: darkMode ? "#0f172a" : "#f1f5f9" }}>
        <div style={{ color: "#94a3b8", fontFamily: "monospace", fontSize: 14, letterSpacing: loadError ? 0 : 3 }}>{loadError || "LOADING…"}</div>
      </div>
    );
  }

  if (showStats && statsAllowed) {
    return <StatsPage darkMode={darkMode} onBack={() => setShowStats(false)} />;
  }

  // Kun de rigtige kategorier tælles med, ikke ticketFiltering
  const totalEmails = CATEGORIES.reduce((sum, cat) => sum + (emailCounts[cat] || 0), 0);
  const uncovered = uncoveredInboxes(assignments, emailCounts, away);
  const nextDay = nextWorkday(today);
  const upcomingCoordinator = nextCoordinator(coordinator, awayOn(nextDay, oooStatus, plannedOoo));
  const ticketFilteringDone = emailCounts.ticketFiltering === 1;

  const btn = {
    display: "inline-flex", alignItems: "center", gap: 6,
    borderRadius: 8, padding: "6px 16px", cursor: "pointer",
    fontWeight: 700, fontSize: 14, userSelect: "none",
  };

  const gridLine = darkMode ? "rgba(148,163,184,0.03)" : "rgba(0,0,0,0.03)";

  return (
    <div className={`board ${darkMode ? "dark" : "light"}`} style={{
      background: t.pageBg,
      fontFamily: "'DM Sans', 'Segoe UI', sans-serif",
      padding: "10px", display: "flex", flexDirection: "column",
      position: "relative",
      boxSizing: "border-box",
      width: "100%",
      overflowX: "hidden",
    }}>
      <div style={{
        position: "fixed", inset: 0, pointerEvents: "none", zIndex: 0,
        backgroundImage: `linear-gradient(${gridLine} 1px, transparent 1px), linear-gradient(90deg, ${gridLine} 1px, transparent 1px)`,
        backgroundSize: "40px 40px",
      }} />

      {toast && (
        <div style={{
          position: "fixed", bottom: 28, right: 28, zIndex: 100,
          background: t.toastBg, color: "#fff", fontWeight: 600,
          padding: "10px 20px", borderRadius: 10, fontSize: 13,
          boxShadow: "0 8px 32px rgba(34,197,94,0.3)",
        }}>{toast}</div>
      )}

      <div style={{ position: "relative", zIndex: 1, maxWidth: "100%", margin: "0 auto", width: "100%", flex: "1 0 auto", display: "flex", flexDirection: "column" }}>

        <div style={{ marginBottom: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>

            {/* VENSTRE: Workload, Pass Coord og Ticket Filtering */}
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div
                onClick={cycleWorkload}
                title={canEdit ? "Click to change workload status" : "Workload status"}
                style={{ ...btn, cursor: canEdit ? "pointer" : "default", gap: 10, background: workloadColor, color: "#fff", boxShadow: `0 0 12px ${workloadColor}80` }}
              >
                Workload
              </div>
              {canEdit && (
                <div
                  onClick={passCoordinator}
                  title="Pass coordinator to next available person"
                  style={{ ...btn, background: t.badgeBg, border: "1px solid #3b82f6", color: "#60a5fa" }}
                >
                  ⭐ Pass Coord
                </div>
              )}
              <span style={{ color: t.textMuted, fontSize: 14 }}>
                Next ({formatDay(nextDay, { weekday: "short" })}): <strong style={{ color: t.text }}>{upcomingCoordinator}</strong>
              </span>
              <div
                onClick={toggleTicketFiltering}
                title={ticketFilteringDone ? "Ticket filtering is done – click to undo" : "Click when ticket filtering is done"}
                style={{
                  ...btn,
                  cursor: canEdit ? "pointer" : "default",
                  background: ticketFilteringDone ? "#16a34a" : "#dc2626",
                  border: ticketFilteringDone ? "2px solid #14532d" : "2px solid #7f1d1d",
                  color: "#fff",
                }}
              >
                {ticketFilteringDone ? "✓ Ticket Filtering: Done" : "✗ Ticket Filtering: To do"}
              </div>
            </div>

            {/* HØJRE: emails, Reset og Light */}
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <div style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                background: t.badgeBg, border: `1px solid ${t.border}`,
                borderRadius: 20, padding: "5px 14px",
              }}>
                <span style={{ fontSize: 15 }}>📧</span>
                <span style={{ color: totalEmails > 0 ? t.inputColor : t.textFaint, fontSize: 13, fontWeight: 600 }}>
                  {totalEmails} emails
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAbsenceDialog({ person: "" })}
                style={{ ...btn, fontFamily: "inherit", background: t.badgeBg, border: `1px solid ${t.border}`, color: t.badgeText }}
              >
                ✈️ Absence
              </button>
              {statsAllowed && (
                <button
                  type="button"
                  onClick={() => setShowStats(true)}
                  style={{ ...btn, fontFamily: "inherit", background: t.badgeBg, border: `1px solid ${t.border}`, color: t.badgeText }}
                >
                  📊 Statistics
                </button>
              )}
              {canEdit && (
                <div
                  onClick={resetBoard}
                  title="Reset all assignments and email counts"
                  style={{ ...btn, background: t.badgeBg, border: `1px solid ${t.border}`, color: t.badgeText }}
                >
                  🔄 Reset
                </div>
              )}
              <div
                onClick={() => setDarkMode(prev => !prev)}
                title="Toggle light/dark mode"
                style={{ ...btn, background: t.toggleBg, border: `1px solid ${t.border}`, color: t.toggleText }}
              >
                {darkMode ? "☀️ Light" : "🌙 Dark"}
              </div>
            </div>
          </div>
        </div>

        {uncovered.length > 0 && (
          <div className="board-alert" role="status">
            <strong>⚠️ Nobody available:</strong>
            {uncovered.map(({ cat, emails, assigned }) => (
              <span key={cat}>
                <strong>{categoryLabel(cat)}</strong> has {emails} email{emails === 1 ? "" : "s"}
                {assigned.length > 0 && ` (${assigned.join(", ")} ${assigned.length === 1 ? "is" : "are"} OOO)`}
              </span>
            ))}
          </div>
        )}

        <div style={{
          background: t.tableBg,
          borderRadius: 16, flex: "1 0 auto", display: "flex", flexDirection: "column",
          border: `1px solid ${t.border}`,
          overflow: "hidden",
          boxShadow: darkMode ? "0 24px 80px rgba(0,0,0,0.5)" : "0 4px 32px rgba(0,0,0,0.08)",
        }}>
          <div className="board-scroll">
            <table className="board-table">
              <thead>
                <tr style={{ background: t.tableHeader }}>
                  <th className="name col-name" style={{
                    padding: "8px 10px", textAlign: "left", color: t.textMuted,
                    fontSize: 11, letterSpacing: 2, textTransform: "uppercase", fontWeight: 600,
                    borderBottom: `1px solid ${t.border}`,
                  }}>Team Member</th>
                  {CATEGORIES.map(cat => {
                    const col = CATEGORY_COLORS[cat];
                    const count = getColumnCount(cat);
                    return (
                      <th key={cat} className={uncovered.some(inbox => inbox.cat === cat) ? "uncovered" : undefined} style={{ padding: "6px 2px", textAlign: "center", borderBottom: `1px solid ${t.border}` }}>
                        <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                          <span className="category" style={{
                            fontWeight: 700, letterSpacing: 0, textTransform: "uppercase",
                            color: col.accent,
                          }}>
                            {categoryLabel(cat)}
                          </span>
                          <input
                            type="number"
                            min="0"
                            value={emailCounts[cat] ?? 0}
                            onFocus={(event) => event.target.select()}
                            onChange={e => updateEmailCount(cat, e.target.value)}
                            onBlur={e => saveField("emailCounts", cat, Math.max(0, parseInt(e.target.value) || 0))}
                            readOnly={!canEdit}
                            title={canEdit ? "Emails in this inbox" : undefined}
                            style={{
                              width: 42, textAlign: "center",
                              background: t.inputBg, border: `1px solid ${t.border}`,
                              borderRadius: 6,
                              color: (emailCounts[cat] ?? 0) > 0 ? t.inputColor : t.textFaint,
                              fontSize: 18, padding: "2px 4px", outline: "none",
                              cursor: canEdit ? "text" : "default",
                            }}
                          />
                          <span style={{
                            width: 30, height: 30, borderRadius: "50%",
                            background: count > 0 ? col.accent : t.badgeBg,
                            color: count > 0 ? "#fff" : t.textFaint,
                            fontSize: 14, fontWeight: 700,
                            display: "flex", alignItems: "center", justifyContent: "center",
                            border: `1px solid ${count > 0 ? col.accent : t.border}`,
                          }}>
                            {count}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                  <th className="col-comment" style={{
                    padding: "8px 8px", textAlign: "left", color: t.textMuted,
                    fontSize: 11, letterSpacing: 2, textTransform: "uppercase", fontWeight: 600,
                    borderBottom: `1px solid ${t.border}`,
                  }}>Comment</th>
                  <th className="col-ooo" style={{
                    padding: "8px 4px", textAlign: "center", color: t.textFaint,
                    fontSize: 10, letterSpacing: 1.5, textTransform: "uppercase", fontWeight: 600,
                    borderBottom: `1px solid ${t.border}`,
                  }}>OOO</th>
                </tr>
              </thead>
              <tbody>
                {PEOPLE.map((person, pi) => {
                  const isOoo = away[person];
                  const period = plannedPeriod(plannedOoo, person, today);
                  const isCoord = coordinator === person;
                  const hue = (pi * 43) % 360;
                  return (
                    <tr
                      key={person}
                      className={isOoo ? "away" : isCoord ? "coordinator" : undefined}
                    >
                      <td className="name" style={{ padding: "8px 10px", borderBottom: `1px solid ${t.borderLight}`, verticalAlign: "middle" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <div style={{
                            width: 30, height: 30, borderRadius: "50%",
                            background: `hsl(${hue}, 60%, ${darkMode ? "35%" : "45%"})`,
                            border: isCoord
                              ? "2px solid #3b82f6"
                              : `2px solid hsl(${hue}, 60%, ${darkMode ? "50%" : "60%"})`,
                            display: "flex", alignItems: "center", justifyContent: "center",
                            fontSize: 11, fontWeight: 700, color: "#fff", flexShrink: 0,
                            boxShadow: isCoord ? "0 0 8px #3b82f680" : "none",
                          }}>{isOoo ? "✈️" : person[0]}</div>
                          <span style={{ color: t.text, fontWeight: 600, fontSize: 15 }}>{person}</span>
                          {isCoord && (
                            <span style={{
                              fontSize: 10, fontWeight: 700, color: "#60a5fa",
                              background: darkMode ? "#3b82f620" : "#dbeafe",
                              border: "1px solid #3b82f640",
                              padding: "2px 7px", borderRadius: 6, whiteSpace: "nowrap",
                            }}>⭐ Coord</span>
                          )}
                          {isOoo && (
                            <span className="away-label">
                              OUT OF OFFICE{period && <><br />until {formatDay(period.to)}</>}
                            </span>
                          )}
                        </div>
                      </td>
                      {CATEGORIES.map(cat => {
                        const active = assignments[person][cat];
                        const col = CATEGORY_COLORS[cat];
                        const key = `${person}-${cat}`;
                        const hovered = hoveredCell === key;
                        return (
                          <td key={cat} style={{ padding: "6px 4px", textAlign: "center", borderBottom: `1px solid ${t.borderLight}` }}>
                            <button
                              className={`cell ${active ? "assigned" : ""}`}
                              onClick={() => toggle(person, cat)}
                              onMouseEnter={() => setHoveredCell(key)}
                              onMouseLeave={() => setHoveredCell(null)}
                              disabled={!canEdit}
                              title={canEdit ? `${active ? "Remove" : "Assign"} ${person} → ${cat}` : "View only"}
                              style={{
                                width: 30, height: 30, borderRadius: 6,
                                border: active ? `2px solid ${col.accent}` : `1.5px solid ${t.border}`,
                                background: active ? col.bg : (hovered && canEdit ? t.cellHover : "transparent"),
                                cursor: canEdit ? "pointer" : "default",
                                display: "flex", alignItems: "center", justifyContent: "center",
                                margin: "0 auto",
                                opacity: canEdit ? 1 : 0.85,
                                transform: hovered && !active && canEdit ? "scale(1.15)" : active ? "scale(1.05)" : "scale(1)",
                                boxShadow: active ? `0 0 12px ${col.accent}40` : "none",
                              }}
                            >
                              {active ? (
                                <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                                  <path d="M2 7L6 11L12 3" stroke={col.accent} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                              ) : (
                                <div style={{
                                  width: 6, height: 6, borderRadius: "50%",
                                  background: hovered && canEdit ? t.dotHover : t.dotInactive,
                                }} />
                              )}
                            </button>
                          </td>
                        );
                      })}
                      <td style={{ padding: "10px 12px", borderBottom: `1px solid ${t.borderLight}`, verticalAlign: "middle" }}>
                        <CommentField
                          value={comments[person] || ""}
                          canEdit={canEdit}
                          label={`Note for ${person}`}
                          onChange={text => updateComment(person, text)}
                          onSave={text => saveField("comments", person, text)}
                        />
                      </td>
                      <td style={{ padding: "6px 4px", textAlign: "center", borderBottom: `1px solid ${t.borderLight}` }}>
                        <button
                          onClick={() => toggleOoo(person)}
                          disabled={!canEdit}
                          title={!isOoo ? "Mark as out of office" : oooStatus[person] ? "Mark as available" : "Change planned absence"}
                          style={{
                            background: isOoo ? "#ef444420" : "none",
                            border: isOoo ? "2px solid #ef4444" : `2px solid ${t.border}`,
                            borderRadius: 8,
                            cursor: canEdit ? "pointer" : "default",
                            fontSize: 16, padding: "3px 6px",
                            opacity: canEdit ? 1 : 0.7,
                            transition: "all 0.2s",
                            boxShadow: isOoo ? "0 0 12px #ef444460" : "none",
                            transform: isOoo ? "scale(1.15)" : "scale(1)",
                            display: "flex", alignItems: "center", justifyContent: "center",
                            margin: "0 auto",
                          }}
                        >✈️</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{
            padding: "8px 20px", borderTop: `1px solid ${t.border}`,
            display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8,
          }}>
            <span style={{ color: t.footerText, fontSize: 11 }}>
              Shared board · assign tasks and comments · auto-saves to the cloud
            </span>
            <span style={{ color: t.textDim, fontSize: 11 }}>
              {PEOPLE.length} members · {CATEGORIES.length} categories
            </span>
          </div>
        </div>

        {(() => {
          const unassigned = PEOPLE.filter(p => getRowCount(p) === 0 && !away[p]);
          if (unassigned.length === 0) return null;
          return (
            <div style={{
              marginTop: 10, padding: "8px 18px", borderRadius: 10,
              background: t.warningBg, border: `1px solid ${t.warningBorder}`,
              color: t.warningText, fontSize: 12, display: "flex", alignItems: "center", gap: 8,
            }}>
              <span>⚠️</span>
              <span>No tasks assigned yet to: <strong>{unassigned.join(", ")}</strong></span>
            </div>
          );
        })()}
      </div>

      {absenceDialog && (
        <AbsenceDialog
          planned={plannedOoo}
          today={today}
          person={absenceDialog.person}
          canEdit={canEdit}
          onAdd={(person, period) => savePlanned(person, addPeriod(plannedOoo[person], period, today))}
          onRemove={(person, period) => savePlanned(person, plannedOoo[person].filter(other => other !== period))}
          onClose={() => setAbsenceDialog(null)}
        />
      )}

      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
        * { box-sizing: border-box; }
        button:disabled { opacity: 0.7; }
        input[type=number] { -moz-appearance: textfield; }
        input[type=number]::-webkit-inner-spin-button,
        input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
      `}</style>
    </div>
  );
}
