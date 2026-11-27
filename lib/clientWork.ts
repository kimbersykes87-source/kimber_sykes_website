import clientNotesData from "@/data/client-notes.json";
import { agencies, clients, mapCountries, projects } from "@/lib/data";
import type { LogoEntry, Project } from "@/lib/types";

/** Short, factual notes for brands with no case study. Filled in from Kimber's own answers only. */
const clientNotes = clientNotesData as Record<string, string>;

/** Client names used in projects or the map that differ from the logo entry's name. */
const CLIENT_ALIASES: Record<string, string[]> = {
  aperol: ["Aperol Spritz"],
};

/** Map-only clients that have no logo but should still be listed. */
const EXTRA_CLIENTS: { id: string; name: string }[] = [{ id: "arise-fashion", name: "Arise Fashion" }];

const SECTOR_LABEL: Record<string, string> = {
  "B2B Tech": "B2B tech conferences",
  Consumer: "Consumer brand activations",
  Sports: "Sports sponsorship",
};

function norm(s: string | undefined): string {
  return (s ?? "").toLowerCase().replace(/&/g, "and").trim();
}

export type ClientWork = {
  id: string;
  name: string;
  sectors: string[];
  caseStudies: Project[];
  /** Other delivery already published on the Where map: "Project (Agency, Year)". */
  otherWork: string[];
  note?: string;
};

function keysFor(id: string, names: string[]): Set<string> {
  const k = new Set(names.map(norm).filter(Boolean));
  for (const a of CLIENT_ALIASES[id] ?? []) k.add(norm(a));
  return k;
}

function build(id: string, name: string, keys: Set<string>): ClientWork {
  const caseStudies = projects.filter((p) => keys.has(norm(p.client)));
  const covered = new Set(caseStudies.map((p) => `${norm(p.agency)}|${p.year}`));
  const seen = new Set<string>();
  const otherWork: string[] = [];
  for (const country of mapCountries) {
    for (const row of country.projects) {
      if (!keys.has(norm(row.client))) continue;
      if (covered.has(`${norm(row.agency)}|${row.year}`)) continue;
      // Already a case study under another brand entry (e.g. Google Cloud Summit under Google Cloud).
      if (projects.some((p) => p.year === row.year && norm(p.agency) === norm(row.agency) && norm(p.project) === norm(row.project))) continue;
      const label = `${row.project} (${[row.agency !== "Independent" ? row.agency : "", row.year].filter(Boolean).join(", ")})`;
      if (seen.has(label)) continue;
      seen.add(label);
      otherWork.push(label);
    }
  }
  const sectors = [...new Set(caseStudies.map((p) => SECTOR_LABEL[p.sector]).filter(Boolean))];
  return { id, name, sectors, caseStudies, otherWork, note: clientNotes[id] || undefined };
}

export function getClientWork(): ClientWork[] {
  const rows = clients.map((c: LogoEntry) => build(c.id, c.name, keysFor(c.id, [c.name, c.alt])));
  for (const extra of EXTRA_CLIENTS) rows.push(build(extra.id, extra.name, keysFor(extra.id, [extra.name])));
  return rows;
}

export type AgencyWork = { id: string; name: string; caseStudies: Project[] };

export function getAgencyWork(): AgencyWork[] {
  return agencies.map((a) => ({
    id: a.id,
    name: a.name,
    caseStudies: projects.filter((p) => norm(p.agency) === norm(a.name)),
  }));
}
