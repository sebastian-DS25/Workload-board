// Datakilde til statistiksiden. Eneste sted, siden kender til Supabase.
//
// Ved flytning til Azure erstattes funktionerne af kald til API'et,
// som tjekker e-mailen fra Microsoft-loginet. Adgangen skal altid
// håndhæves dér, hvor data ligger. Her i browseren er den kun kosmetisk.
import { supabase } from "./supabase.js";

export async function canViewStats() {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc("can_view_stats");
  if (error) {
    console.error("Stats access check failed:", error);
    return false;
  }
  return data === true;
}

// Én række pr. arbejdsdag, ældste først. Navne på fraværende hentes
// bevidst ikke: statistikken viser bemanding, ikke enkeltpersoner.
export async function loadWorkloadLog() {
  const { data, error } = await supabase
    .from("workload_log")
    .select("log_date, level, email_total, email_counts, staff_available, staff_total")
    .order("log_date", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return data.reverse();
}

// Optællinger kl. 9 og 12:15 med antal personer pr. indbakke, uden navne
// (supabase/inbox_snapshots.sql)
export async function loadInboxSnapshots() {
  const { data, error } = await supabase
    .from("inbox_snapshots")
    .select("log_date, slot, email_counts, staffing, counted")
    .order("log_date", { ascending: false })
    .limit(1000);
  if (error) throw error;
  return data;
}
