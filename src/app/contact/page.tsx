import type { Metadata } from "next";
import Link from "next/link";
import { DocDropLogo } from "@/components/PortalShell";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { ContactFormClient } from "@/components/ContactFormClient";

export const metadata: Metadata = {
  title: "Contact Clinic Support",
  description:
    "Contact the SwasthyaFlow DocDrop team for outpatient clinic onboarding, multilingual voice intake setup, or patient support.",
  alternates: { canonical: "/contact" },
  openGraph: {
    title: "Contact Clinic Support | SwasthyaFlow DocDrop",
    description:
      "Reach SwasthyaFlow DocDrop for clinic onboarding, AI voice intake, and patient privacy questions.",
    url: "/contact",
    images: [{ url: "/og-banner.webp", width: 1200, height: 630 }],
  },
};

export default function ContactPage() {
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
          <Link href="/privacy-policy" className="hover:text-[#243415]">Privacy</Link>
        </nav>
      </header>

      <main className="mx-auto max-w-4xl px-6 pb-20 pt-6 space-y-6">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Contact", href: "/contact" },
          ]}
        />

        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
            CLINIC SUPPORT &amp; ONBOARDING
          </p>
          <h1 className="mt-2 text-3xl font-light tracking-[-0.03em]">
            Contact SwasthyaFlow Support
          </h1>
          <p className="mt-2 text-sm text-[#5A6B4F]">
            Have questions about multilingual AI voice intake, pre-booking, or clinic deployment? Send us a note below.
          </p>
        </div>

        <ContactFormClient />
      </main>
    </div>
  );
}
