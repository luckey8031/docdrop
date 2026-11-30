"use client";

import React, { useState } from "react";
import { CheckCircle2, Send } from "lucide-react";

export function ContactFormClient() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim(),
          subject: subject.trim(),
          message: message.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Could not submit your message.");
      }
      setSubmittedId(json.id);
      setName("");
      setEmail("");
      setPhone("");
      setSubject("");
      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed.");
    } finally {
      setBusy(false);
    }
  };

  if (submittedId) {
    return (
      <div className="sf-card-strong p-8 text-center space-y-3">
        <CheckCircle2 className="mx-auto h-10 w-10 text-[#1D4225]" />
        <h2 className="text-2xl font-light text-[#243415]">Message Received</h2>
        <p className="text-sm text-[#5A6B4F]">
          Thank you for reaching out. Reference ID:{" "}
          <span className="font-mono text-[#243415]">{submittedId.slice(0, 8)}</span>
        </p>
        <button
          type="button"
          onClick={() => setSubmittedId(null)}
          className="sf-btn-secondary mt-2 min-h-[40px] px-5 text-xs font-medium"
        >
          Send Another Message
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="sf-card-strong p-6 space-y-4">
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#8E2424]"
        >
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="contact-name"
            className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
          >
            Full Name *
          </label>
          <input
            id="contact-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Dr. / Patient Name"
            className="sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="contact-email"
            className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
          >
            Email Address *
          </label>
          <input
            id="contact-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@clinic.org"
            className="sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="contact-phone"
            className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
          >
            Phone (Optional)
          </label>
          <input
            id="contact-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 98765 43210"
            className="sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm"
          />
        </div>
        <div>
          <label
            htmlFor="contact-subject"
            className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
          >
            Subject *
          </label>
          <input
            id="contact-subject"
            type="text"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Clinic onboarding / Support"
            className="sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="contact-message"
          className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
        >
          Message *
        </label>
        <textarea
          id="contact-message"
          rows={4}
          required
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="How can our clinic support team help?"
          className="sf-input mt-1 w-full px-3.5 py-2.5 text-sm"
        />
      </div>

      <button
        type="submit"
        disabled={busy}
        className="sf-btn-primary inline-flex min-h-[46px] items-center gap-2 px-6 text-sm font-medium disabled:opacity-40"
      >
        <Send className="h-4 w-4" />
        <span>{busy ? "Sending..." : "Send Message"}</span>
      </button>
    </form>
  );
}
