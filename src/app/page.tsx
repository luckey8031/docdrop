import Link from "next/link";
import { ArrowRight, Pill, Stethoscope, User, Users } from "lucide-react";
import { DocDropLogo } from "@/components/PortalShell";

export const dynamic = "force-dynamic";

const ROLES = [
  {
    href: "/reception",
    eyebrow: "FRONT DESK",
    title: "Reception",
    description: "Register patients, choose intake mode, manage today's queue, bookings, and after-visit dispatch.",
    icon: Users,
  },
  {
    href: "/doctor",
    eyebrow: "CONSULTATION",
    title: "Doctor",
    description: "Priority queue, 20-second structured pre-consult brief, short consult form, quantified Rx, and Sign & Send.",
    icon: Stethoscope,
  },
  {
    href: "/pharmacy",
    eyebrow: "DISPENSING",
    title: "Pharmacy",
    description: "Signed prescriptions inbox, FEFO batch dispensing, stock receiving, and transactional ledger.",
    icon: Pill,
  },
  {
    href: "/patient",
    eyebrow: "VERIFIED VISIT",
    title: "Patient",
    description: "Open your clinic invite link to complete intake, upload earlier reports, and view your signed summary.",
    icon: User,
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen text-[#243415]">
      <header className="mx-auto flex h-20 max-w-5xl items-center justify-between px-6">
        <div className="flex items-center gap-3">
          <DocDropLogo className="h-8 w-8" />
          <span className="text-xl font-normal tracking-tight">DocDrop</span>
        </div>
        <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
          Clinic Voice OS • SwasthyaFlow
        </span>
      </header>

      <main className="mx-auto max-w-5xl px-6 pb-20 pt-8 sm:pt-14">
        <div className="max-w-2xl">
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
            BOTANICAL CLINICAL PRECISION
          </p>
          <h1 className="mt-3 text-4xl font-light leading-[1.08] tracking-[-0.03em] text-[#243415] sm:text-5xl">
            One clear step per screen.
          </h1>
          <p className="mt-4 text-base font-light leading-relaxed text-[#303816]/85">
            Choose your clinic role to begin. Every workflow is isolated by tenant row-level security and backed by deterministic clinical safety rules.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Link
              href="/pre-book"
              className="sf-btn-primary inline-flex min-h-[42px] items-center px-5 text-xs font-medium"
            >
              Pre-Book Appointment →
            </Link>
            <Link
              href="/call"
              className="sf-btn-secondary inline-flex min-h-[42px] items-center px-5 text-xs font-medium"
            >
              Start AI Voice Intake Call
            </Link>
          </div>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2">
          {ROLES.map((role) => {
            const Icon = role.icon;
            return (
              <Link
                key={role.href}
                href={role.href}
                className="sf-card group flex flex-col justify-between p-6 transition-all duration-200 hover:border-[#243415]/35 hover:bg-[#FFFDF5]/90"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#6E8F52]">
                      {role.eyebrow}
                    </span>
                    <Icon
                      className="h-5 w-5 text-[#243415]/60 transition-colors group-hover:text-[#243B27]"
                      aria-hidden="true"
                    />
                  </div>
                  <h2 className="mt-3 text-2xl font-normal tracking-[-0.02em] text-[#243415]">
                    {role.title}
                  </h2>
                  <p className="mt-2 text-sm font-normal leading-relaxed text-[#303816]/80">
                    {role.description}
                  </p>
                </div>

                <div className="mt-6 flex items-center justify-between border-b border-[#303816]/30 pb-2 text-sm font-medium text-[#243415] transition-colors group-hover:border-[#243415]">
                  <span>Open {role.title}</span>
                  <ArrowRight
                    className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1.5"
                    aria-hidden="true"
                  />
                </div>
              </Link>
            );
          })}
        </div>

        <footer className="mt-16 border-t border-[#243415]/12 pt-8 flex flex-wrap items-center justify-between gap-4 text-xs text-[#5A6B4F]">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/og-banner.webp"
              alt="SwasthyaFlow DocDrop Clinic Voice OS preview banner"
              loading="lazy"
              width={96}
              height={50}
              className="rounded-lg border border-[#243415]/15 object-cover"
            />
            <span>© 2026 SwasthyaFlow • DocDrop Clinic Voice OS</span>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-4 font-medium">
            <Link href="/pre-book" className="hover:text-[#243415]">Pre-Book</Link>
            <Link href="/queue" className="hover:text-[#243415]">Live Queue</Link>
            <Link href="/admin" className="hover:text-[#243415]">Clinic Admin</Link>
            <Link href="/call" className="hover:text-[#243415]">AI Voice Call</Link>
            <Link href="/privacy-policy" className="hover:text-[#243415]">Privacy Policy</Link>
            <Link href="/contact" className="hover:text-[#243415]">Contact</Link>
          </nav>
        </footer>
      </main>
    </div>
  );
}
