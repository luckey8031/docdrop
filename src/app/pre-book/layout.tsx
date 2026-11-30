import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pre-Book Clinic Appointment with AI Voice Intake",
  description:
    "Choose your doctor and appointment slot, complete a 1-minute multilingual AI voice symptom intake, and attach your summary directly for the doctor.",
  alternates: { canonical: "/pre-book" },
  openGraph: {
    title: "Pre-Book Clinic Appointment | SwasthyaFlow DocDrop",
    description:
      "Book your outpatient slot and attach a 1-minute multilingual AI voice symptom brief for your doctor.",
    url: "/pre-book",
    images: [{ url: "/og-banner.webp", width: 1200, height: 630 }],
  },
};

export default function PreBookLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
