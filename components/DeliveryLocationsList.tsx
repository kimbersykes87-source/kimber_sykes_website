import Link from "next/link";
import { clientAndProject } from "@/lib/case-study-meta";
import { deliveryLocations } from "@/lib/data";
import { formatDeliveryLocationLine, getCaseStudiesForDeliveryCountry } from "@/lib/deliveryLocations";

export function DeliveryLocationsList() {
  return (
    <section className="mt-10" aria-labelledby="delivery-locations-heading">
      <h2 id="delivery-locations-heading" className="font-display text-xl font-semibold sm:text-2xl">
        Countries with on-site project delivery
      </h2>
      <ul className="mt-6 max-w-3xl space-y-4 text-[var(--color-muted)] leading-relaxed">
        {deliveryLocations.map((row) => {
          const work = getCaseStudiesForDeliveryCountry(row.country);
          return (
            <li key={row.country}>
              {formatDeliveryLocationLine(row.country, row.cities)}
              {work.length ? (
                <span className="block text-sm">
                  {"Case studies: "}
                  {work.map((p, i) => (
                    <span key={p.slug}>
                      {i > 0 ? ", " : ""}
                      <Link href={`/work/${p.slug}`} className="text-[var(--color-accent)] hover:underline">
                        {clientAndProject(p)}
                      </Link>
                    </span>
                  ))}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
