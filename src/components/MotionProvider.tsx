"use client";

import React, { useEffect, useId, useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import Lenis from "lenis";
import { X } from "lucide-react";

let gsapPluginsRegistered = false;
function ensureGsapPlugins() {
  if (!gsapPluginsRegistered && typeof window !== "undefined") {
    gsap.registerPlugin(ScrollTrigger, useGSAP);
    gsapPluginsRegistered = true;
  }
}

export interface MotionProviderProps {
  children: React.ReactNode;
  activeKey?: string;
}

/**
 * Unified GSAP 3 + Lenis single RAF ticker with prefers-reduced-motion
 * support, GPU-only transforms, and full unmount cleanup.
 */
export function MotionProvider({ children, activeKey }: MotionProviderProps) {
  const scopeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ensureGsapPlugins();

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      return;
    }

    const lenis = new Lenis({
      duration: 1.0,
      smoothWheel: true,
      touchMultiplier: 1.5,
    });

    const onScroll = () => {
      ScrollTrigger.update();
    };
    const onTick = (time: number) => {
      lenis.raf(time * 1000);
    };

    lenis.on("scroll", onScroll);
    gsap.ticker.add(onTick);
    gsap.ticker.lagSmoothing(0);

    return () => {
      lenis.off("scroll", onScroll);
      gsap.ticker.remove(onTick);
      lenis.destroy();
    };
  }, []);

  useGSAP(
    () => {
      ensureGsapPlugins();
      const mm = gsap.matchMedia();

      mm.add(
        {
          reduceMotion: "(prefers-reduced-motion: reduce)",
          motionSafe: "(prefers-reduced-motion: no-preference)",
        },
        (context) => {
          const isReduced = Boolean(context.conditions?.reduceMotion);
          const panels = gsap.utils.toArray<HTMLElement>(
            "[data-motion-panel]",
            scopeRef.current ?? undefined
          );
          const cards = gsap.utils.toArray<HTMLElement>(
            "[data-motion-card]",
            scopeRef.current ?? undefined
          );

          if (isReduced) {
            if (panels.length) {
              gsap.set(panels, { opacity: 1, x: 0, y: 0, scale: 1 });
            }
            if (cards.length) {
              gsap.set(cards, { opacity: 1, x: 0, y: 0, scale: 1 });
            }
            return;
          }

          if (panels.length) {
            gsap.fromTo(
              panels,
              { opacity: 0, y: 10 },
              {
                opacity: 1,
                y: 0,
                duration: 0.24,
                ease: "power2.out",
                clearProps: "transform",
              }
            );
          }

          if (cards.length) {
            gsap.fromTo(
              cards,
              { opacity: 0, y: 8, scale: 0.99 },
              {
                opacity: 1,
                y: 0,
                scale: 1,
                duration: 0.26,
                stagger: 0.04,
                ease: "power2.out",
                clearProps: "transform",
              }
            );
          }
        }
      );

      const rafId = requestAnimationFrame(() => {
        ScrollTrigger.refresh();
      });

      return () => {
        cancelAnimationFrame(rafId);
        mm.revert();
      };
    },
    { scope: scopeRef, dependencies: [activeKey] }
  );

  return (
    <div ref={scopeRef} className="w-full">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Accessible Native <dialog> Wrapper (showModal + closedby="any" + Safari)
// ---------------------------------------------------------------------------

export interface NativeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export function NativeDialog({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = "max-w-3xl",
  children,
}: NativeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pointerDownOutsideRef = useRef(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;

    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;

    const handleNativeClose = () => {
      el.returnValue = "";
      onClose();
    };
    el.addEventListener("close", handleNativeClose);

    // Safari light-dismiss fallback when closedBy isn't natively supported
    const supportsClosedBy = "closedBy" in HTMLDialogElement.prototype;
    const isOutsideRect = (clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect();
      return (
        clientX < rect.left ||
        clientX > rect.right ||
        clientY < rect.top ||
        clientY > rect.bottom
      );
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (supportsClosedBy || !el.open) return;
      pointerDownOutsideRef.current = isOutsideRect(e.clientX, e.clientY);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (supportsClosedBy || !el.open) return;
      if (pointerDownOutsideRef.current && isOutsideRect(e.clientX, e.clientY)) {
        el.close();
      }
      pointerDownOutsideRef.current = false;
    };

    el.addEventListener("pointerdown", handlePointerDown);
    el.addEventListener("pointerup", handlePointerUp);

    return () => {
      el.removeEventListener("close", handleNativeClose);
      el.removeEventListener("pointerdown", handlePointerDown);
      el.removeEventListener("pointerup", handlePointerUp);
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      className={`w-[calc(100%-1.5rem)] ${maxWidthClass} rounded-2xl border border-slate-300 bg-white p-0 text-slate-900 shadow-2xl`}
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
        <div className="min-w-0">
          <h1 id={titleId} className="text-lg font-bold text-slate-900">
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-0.5 text-sm text-slate-600">{subtitle}</p>
          ) : null}
        </div>
        <button
          type="button"
          autoFocus
          onClick={() => dialogRef.current?.close()}
          aria-label={`Close ${title}`}
          className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="max-h-[80vh] overflow-y-auto p-5">{children}</div>
    </dialog>
  );
}
