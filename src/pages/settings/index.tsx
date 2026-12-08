import "./settings.css";

import { useEffect } from "react";
import { Outlet, useLocation } from "react-router";

export function SettingsLayout() {
  const { hash, key } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const frame = requestAnimationFrame(() => {
      document
        .getElementById(hash.slice(1))
        ?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash, key]);

  return (
    <main className="@container/settings container mx-auto px-4 pt-10 pb-6 sm:px-8 sm:pb-8">
      <Outlet />
    </main>
  );
}
