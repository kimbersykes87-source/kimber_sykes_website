import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { agencies, clients } from "@/lib/data";
import { logoFit } from "@/lib/logoDisplay";
import { clientAndProject } from "@/lib/case-study-meta";
import { getAgencyWork, getClientWork } from "@/lib/clientWork";
import { Container, Section } from "@/components/layout";
import { buildPageMetadata, pageTitle } from "@/lib/seo";
import type { ReactNode } from "react";
import type { LogoEntry } from "@/lib/types";

const tileClass = "flex items-center justify-center rounded-lg border border-white/10 bg-black/20 p-3 sm:p-4 lg:p-6";

function LogoTile({ entry, children }: { entry: LogoEntry; children: ReactNode }) {
  if (!entry.url) {
    return <li className={tileClass}>{children}</li>;
  }
  return (
    <li className="flex">
      <a
        href={entry.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${entry.name} website (opens in a new tab)`}
        className={`${tileClass} w-full transition-colors hover:border-white/30 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60`}
      >
        {children}
      </a>
    </li>
  );
}

export const metadata: Metadata = buildPageMetadata({
  title: pageTitle("Clients and Agencies"),
  description:
    "Brands and agencies Kimber Sykes has worked with as Executive Producer, Production Manager or Technical Director, including Google, Netflix and Emirates.",
  path: "/clients",
});

export default function ClientsPage() {
  const clientWork = getClientWork();
  const agencyWork = getAgencyWork();
  return (
    <Section>
      <Container>
        <h1 className="font-display text-3xl font-bold sm:text-4xl">Who I have worked with</h1>

        <h2 className="mt-14 font-display text-xl font-semibold">Brands</h2>
        <ul className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4">
          {clients.map((c) => {
            const logo = logoFit(c);
            return (
              <LogoTile key={c.id} entry={c}>
                <div className="logo-tile-box">
                  <Image
                    src={c.file}
                    alt={c.alt}
                    width={logo.width}
                    height={logo.height}
                    style={logo.style}
                    className={logo.className}
                  />
                </div>
              </LogoTile>
            );
          })}
        </ul>

        <hr className="my-16 border-white/10" />

        <h2 className="font-display text-xl font-semibold">Agencies</h2>
        <ul className="mt-8 grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-4">
          {agencies.map((a) => {
            const logo = logoFit(a);
            return (
              <LogoTile key={a.id} entry={a}>
                <div className="logo-tile-box">
                  <Image
                    src={a.file}
                    alt={a.alt}
                    width={logo.width}
                    height={logo.height}
                    style={logo.style}
                    className={logo.className}
                  />
                </div>
              </LogoTile>
            );
          })}
        </ul>

        <hr className="my-16 border-white/10" />

        <section aria-labelledby="client-work-heading">
          <h2 id="client-work-heading" className="font-display text-xl font-semibold sm:text-2xl">
            What did Kimber deliver for each brand?
          </h2>
          <p className="mt-4 max-w-3xl leading-relaxed text-[var(--color-muted)]">
            Every brand above, with the case studies and other projects Kimber delivered for it, usually through an
            agency.
          </p>
          <ul className="mt-8 grid max-w-4xl gap-5">
            {clientWork.map((c) => (
              <li key={c.id} className="leading-relaxed">
                <p>
                  <strong className="font-semibold">{c.name}</strong>
                  {c.sectors.length ? (
                    <span className="text-[var(--color-muted)]">{` (${c.sectors.join(", ")})`}</span>
                  ) : null}
                </p>
                {c.caseStudies.length ? (
                  <ul className="mt-1 space-y-1 text-[var(--color-muted)]">
                    {c.caseStudies.map((p) => (
                      <li key={p.slug}>
                        <Link href={`/work/${p.slug}`} className="text-[var(--color-accent)] hover:underline">
                          {clientAndProject(p)}
                        </Link>
                        {`: ${p.role}${p.agency && p.agency !== "Independent" ? ` for ${p.agency}` : ""}, ${p.location}, ${p.year}`}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {c.otherWork.length ? (
                  <p className="mt-1 text-[var(--color-muted)]">
                    {c.caseStudies.length ? "Also: " : ""}
                    {c.otherWork.join("; ")}
                  </p>
                ) : null}
                {c.note ? <p className="mt-1 text-[var(--color-muted)]">{c.note}</p> : null}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="agency-work-heading" className="mt-16">
          <h2 id="agency-work-heading" className="font-display text-xl font-semibold sm:text-2xl">
            Which agencies has Kimber worked with?
          </h2>
          <ul className="mt-8 grid max-w-4xl gap-4">
            {agencyWork.map((a) => (
              <li key={a.id} className="leading-relaxed">
                <strong className="font-semibold">{a.name}</strong>
                {a.caseStudies.length ? (
                  <span className="text-[var(--color-muted)]">
                    {": "}
                    {a.caseStudies.map((p, i) => (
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
            ))}
          </ul>
        </section>
      </Container>
    </Section>
  );
}
