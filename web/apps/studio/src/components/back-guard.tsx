"use client";

/**
 * Reloads a page the browser restores from its back-forward cache, so after
 * signing out the back button asks the server again, which sends the visitor
 * to sign in. `Cache-Control: no-store` and sign-out's `Clear-Site-Data`
 * already keep most browsers from restoring; this catches the rest.
 */
import { useEffect } from "react";

export function BackGuard() {
  useEffect(() => {
    const reload = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", reload);
    return () => {
      window.removeEventListener("pageshow", reload);
    };
  }, []);
  return null;
}
