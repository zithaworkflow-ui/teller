"use client";

import { useSyncExternalStore } from "react";

const CONSENT_COOKIE = "t_cookie_notice";
const CONSENT_CHANGE_EVENT = "t-cookie-notice-change";

function hasAcknowledgedCookieNotice() {
  return document.cookie
    .split(";")
    .some((cookie) => cookie.trim().startsWith(`${CONSENT_COOKIE}=`));
}

export default function CookieNotice() {
  const isAcknowledged = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(CONSENT_CHANGE_EVENT, onChange);
      return () => window.removeEventListener(CONSENT_CHANGE_EVENT, onChange);
    },
    hasAcknowledgedCookieNotice,
    () => false,
  );

  function acknowledgeNotice() {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${CONSENT_COOKIE}=acknowledged; Path=/; Max-Age=15552000; SameSite=Lax${secure}`;
    window.dispatchEvent(new Event(CONSENT_CHANGE_EVENT));
  }

  if (isAcknowledged) return null;

  return (
    <aside
      aria-label="Cookie notice"
      className="fixed inset-x-4 bottom-4 z-[100] mx-auto max-w-3xl rounded-2xl border border-white/10 bg-[#071225]/95 p-5 text-white shadow-2xl shadow-black/40 backdrop-blur-xl sm:inset-x-6 sm:bottom-6 sm:p-6"
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-xl">
          <p className="text-sm font-semibold tracking-wide text-sky-100">Your privacy matters</p>
          <p className="mt-1.5 text-sm leading-6 text-slate-300">
            Craden uses essential browser storage for sign-in and preferences. We don&apos;t use advertising
            or analytics cookies. This notice is remembered in a first-party cookie.
          </p>
        </div>
        <button
          type="button"
          onClick={acknowledgeNotice}
          className="shrink-0 rounded-full bg-blue-100 px-5 py-2.5 text-sm font-semibold text-[#071225] transition hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
        >
          Got it
        </button>
      </div>
    </aside>
  );
}
