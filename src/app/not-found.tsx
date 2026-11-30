import Link from "next/link";
import { DocDropLogo } from "@/components/PortalShell";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 py-16 text-center text-[#243415]">
      <DocDropLogo className="h-10 w-10" />
      <p className="mt-4 font-mono text-xs font-medium uppercase tracking-[0.18em] text-[#5A6B4F]">
        404 • PAGE NOT FOUND
      </p>
      <h1 className="mt-2 text-3xl font-light tracking-[-0.03em] sm:text-4xl">
        We couldn&apos;t find that clinic page.
      </h1>
      <p className="mt-3 max-w-md text-sm text-[#5A6B4F]">
        The link may have moved or expired. Choose one of the main clinic workflows below.
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/"
          className="sf-btn-primary inline-flex min-h-[44px] items-center px-6 text-sm font-medium"
        >
          Go to Home
        </Link>
        <Link
          href="/pre-book"
          className="sf-btn-secondary inline-flex min-h-[44px] items-center px-5 text-sm font-medium"
        >
          Pre-Book Appointment
        </Link>
        <Link
          href="/call"
          className="sf-btn-secondary inline-flex min-h-[44px] items-center px-5 text-sm font-medium"
        >
          AI Voice Intake Call
        </Link>
      </div>
    </div>
  );
}
