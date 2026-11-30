import type { Metadata } from "next";
import Link from "next/link";
import { DocDropLogo } from "@/components/PortalShell";
import { Breadcrumbs } from "@/components/Breadcrumbs";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How SwasthyaFlow DocDrop handles voice audio processing, clinical intake summaries, data retention, and patient privacy rights.",
  alternates: { canonical: "/privacy-policy" },
  openGraph: {
    title: "Privacy Policy | SwasthyaFlow DocDrop",
    description:
      "Voice audio processing, clinical intake summaries, data retention, and patient privacy protections.",
    url: "/privacy-policy",
    images: [{ url: "/og-banner.webp", width: 1200, height: 630 }],
  },
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen text-[#243415]">
      <header className="mx-auto flex h-20 max-w-4xl items-center justify-between px-6">
        <Link href="/" className="flex items-center gap-3">
          <DocDropLogo className="h-8 w-8" />
          <span className="text-xl font-normal tracking-tight">DocDrop</span>
        </Link>
        <nav className="flex items-center gap-4 text-xs font-medium text-[#5A6B4F]">
          <Link href="/pre-book" className="hover:text-[#243415]">Pre-Book</Link>
          <Link href="/call" className="hover:text-[#243415]">Voice Call</Link>
          <Link href="/contact" className="hover:text-[#243415]">Contact</Link>
        </nav>
      </header>

      <main className="mx-auto max-w-4xl px-6 pb-20 pt-6">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Privacy Policy", href: "/privacy-policy" },
          ]}
        />

        <article className="sf-card-strong p-8 space-y-6">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
              PATIENT DATA PROTECTION &amp; CONSENT
            </p>
            <h1 className="mt-2 text-3xl font-light tracking-[-0.03em]">
              Privacy Policy
            </h1>
            <p className="mt-2 text-xs text-[#5A6B4F]">
              Effective Date: November 2026 • SwasthyaFlow DocDrop Clinic Voice OS
            </p>
          </div>

          <section className="space-y-2 text-sm leading-relaxed text-[#303816]/90">
            <h2 className="text-lg font-medium text-[#243415]">
              1. Voice Audio Processing
            </h2>
            <p>
              Patient voice dictation and automated intake calls are processed locally via our clinic-hosted Whisper inference server whenever available. Temporary audio files converted for transcription are deleted immediately after processing. Raw audio retention is disabled by default unless the patient provides explicit opt-in consent.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-[#303816]/90">
            <h2 className="text-lg font-medium text-[#243415]">
              2. Clinical Intake Summaries &amp; Non-Diagnostic Guardrails
            </h2>
            <p>
              Spoken symptoms, onset durations, explicit negations, and medication history are compiled into structured handover briefs strictly to assist the attending clinician. Automated voice intake never issues medical diagnoses or prescriptions without licensed clinician review and confirmation.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-[#303816]/90">
            <h2 className="text-lg font-medium text-[#243415]">
              3. Multi-Tenant Isolation &amp; Data Retention
            </h2>
            <p>
              All clinic records are isolated using PostgreSQL Row-Level Security (RLS). Patient portal links are strictly encounter-scoped so patients can only view their own visit, reports, and queue status. Records are retained in accordance with applicable clinical recordkeeping laws and may be exported or corrected upon verified patient request.
            </p>
          </section>

          <section className="space-y-2 text-sm leading-relaxed text-[#303816]/90">
            <h2 className="text-lg font-medium text-[#243415]">
              4. Your Privacy Rights &amp; Contact
            </h2>
            <p>
              You may withdraw consent for automated calls or WhatsApp updates at any time inside your patient portal, or reach our privacy team directly via our{" "}
              <Link href="/contact" className="font-medium text-[#243B27] underline">
                Contact page
              </Link>
              .
            </p>
          </section>
        </article>
      </main>
    </div>
  );
}
