import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { MobileIntakeClient } from "@/components/IntakeNurseTab";

export const dynamic = "force-dynamic";

export default function MobileIntakePage({
  params,
}: {
  params: { id: string };
}) {
  const encounterId = params?.id || "";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a href="#main-content" className="visually-hidden">
        Skip to main content
      </a>

      <header className="border-b border-slate-300 bg-white px-4 py-3 shadow-sm">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-2">
          <div>
            <h1
              id="main-heading"
              tabIndex={-1}
              className="text-lg font-extrabold text-slate-900"
            >
              Clinic Voice OS — Mobile Patient Voice Intake
            </h1>
            <p className="text-xs text-slate-600">
              Channel A QR Pre-Consult Voice Intake • All Languages &amp; Wispr Flow Ready
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-800 hover:bg-slate-100"
          >
            Back to Clinic Cockpit
          </Link>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-2xl px-4 py-5">
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-teal-300 bg-teal-50 px-3.5 py-2.5 text-xs font-bold text-teal-950">
          <ShieldCheck className="h-4 w-4 shrink-0 text-teal-800" aria-hidden="true" />
          <span>Clinical Guardrail Active: Context Only — No Diagnosis / No Rx</span>
        </div>

        <MobileIntakeClient encounterId={encounterId} />
      </main>
    </div>
  );
}
