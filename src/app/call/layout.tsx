import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Automated AI Clinical Voice Intake Call",
  description:
    "Speak naturally in English, Hindi, Hinglish, Kannada, Tamil, or Telugu. Our clinic voice assistant locks your language and prepares an English brief for your doctor.",
  alternates: { canonical: "/call" },
  openGraph: {
    title: "Automated AI Clinical Voice Intake Call | SwasthyaFlow DocDrop",
    description:
      "Multilingual AI clinical voice intake with automatic Turn-1 language locking and English doctor handover.",
    url: "/call",
    images: [{ url: "/og-banner.webp", width: 1200, height: 630 }],
  },
};

export default function CallLayout({ children }: { children: React.ReactNode }) {
  return children;
}
