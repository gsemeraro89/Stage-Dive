// Site events for GA4 (the tag is in the page head, GoogleTag.tsx). Rendered once by the layout;
// nothing without NEXT_PUBLIC_GA_ID. For now one event: a visit from an AI assistant (ai_referral).
// Microsoft Clarity (owner, 1 Dec 2026): loaded only once the visitor accepts analytics cookies, and only
// where NEXT_PUBLIC_CLARITY_ID is set; told of the consent through its Consent API.
"use client";
import { useEffect } from "react";
import { aiSourceOf, CLARITY_ID, clarityAllowed, clarityUrl, GA_ID, track } from "@/lib/analytics";
import { applyConsent, readConsent, useConsent } from "@/lib/consent";

type Clarity = ((...args: unknown[]) => void) & { q?: unknown[] };
declare global {
  interface Window {
    clarity?: Clarity;
  }
}

function loadClarity(id: string) {
  if (window.clarity) return;
  const clarity: Clarity = (...args: unknown[]) => {
    (clarity.q = clarity.q || []).push(args);
  };
  window.clarity = clarity;
  clarity("consentv2", { ad_Storage: "denied", analytics_Storage: "granted" });
  const s = document.createElement("script");
  s.async = true;
  s.src = clarityUrl(id);
  document.head.appendChild(s);
}

export function Analytics() {
  const consent = useConsent();

  useEffect(() => {
    if (!GA_ID) return;
    const stored = readConsent();
    if (stored) applyConsent(stored);
    const ai = aiSourceOf(document.referrer);
    if (ai) track("ai_referral", { ai_source: ai });
  }, []);

  useEffect(() => {
    if (consent === "unknown") return;
    if (clarityAllowed(consent)) {
      const idle = () => loadClarity(CLARITY_ID);
      if (document.readyState === "complete") setTimeout(idle, 1);
      else window.addEventListener("load", idle, { once: true });
    } else if (consent === "denied" && window.clarity) {
      // Changed their mind: Clarity stops storing cookies and erases the ones it set.
      window.clarity("consentv2", { ad_Storage: "denied", analytics_Storage: "denied" });
    }
  }, [consent]);

  return null;
}
