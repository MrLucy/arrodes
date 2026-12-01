import "./settings.css";

import { Outlet } from "react-router";

export function SettingsLayout() {
  return (
    <main className="@container/settings container mx-auto px-4 pt-10 pb-6 sm:px-8 sm:pb-8">
      <Outlet />
    </main>
  );
}
