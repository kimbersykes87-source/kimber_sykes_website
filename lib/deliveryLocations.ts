import { deliveryLocations, mapCountries, projects } from "@/lib/data";
import type { Project } from "@/lib/types";

/** map.json country name → delivery-locations.json country label */
const MAP_COUNTRY_TO_DELIVERY: Record<string, string> = {
  "United Arab Emirates": "UAE",
  "United Kingdom": "UK",
};

export function formatDeliveryLocationLine(country: string, cities: string[]): string {
  return `${country} (${cities.join(", ")})`;
}

export function getDeliveryCitiesForMapCountry(mapCountryName: string): string[] {
  const label = MAP_COUNTRY_TO_DELIVERY[mapCountryName] ?? mapCountryName;
  return deliveryLocations.find((d) => d.country === label)?.cities ?? [];
}

/** Case studies delivered in a country (delivery-locations label), matched through the map's project rows. */
const COUNTRY_ALIASES: Record<string, string[]> = {
  UK: ["uk", "united kingdom", "england", "scotland", "wales"],
  USA: ["usa", "united states"],
  "United States": ["usa", "united states"],
  UAE: ["uae", "united arab emirates", "dubai"],
};

/** A case study only counts for a country when its own location says it happened there (or worldwide). */
function locatedIn(p: Project, label: string): boolean {
  const loc = p.location.toLowerCase();
  if (loc === "global" || loc === "worldwide") return true;
  const names = COUNTRY_ALIASES[label] ?? [label.toLowerCase()];
  const parts = loc.split(/,|&/).map((s) => s.trim());
  return names.some((n) => parts.includes(n));
}

export function getCaseStudiesForDeliveryCountry(label: string): Project[] {
  const mapName = Object.entries(MAP_COUNTRY_TO_DELIVERY).find(([, v]) => v === label)?.[0] ?? label;
  const country = mapCountries.find((c) => c.country === mapName);
  const norm = (s: string | undefined) => (s ?? "").toLowerCase().replace(/&/g, "and").trim();
  const found: Project[] = [];
  for (const row of country?.projects ?? []) {
    const p = projects.find(
      (x) =>
        (norm(x.client) === norm(row.client) || norm(row.client).startsWith(norm(x.client)) || norm(x.client).startsWith(norm(row.client))) &&
        x.year === row.year &&
        norm(x.agency) === norm(row.agency),
    );
    if (p && locatedIn(p, label) && !found.includes(p)) found.push(p);
  }
  // Case studies whose own location names this country, even without a matching map row.
  for (const p of projects) {
    const loc = p.location.toLowerCase();
    if (loc !== "global" && locatedIn(p, label) && !found.includes(p)) found.push(p);
  }
  return found;
}
