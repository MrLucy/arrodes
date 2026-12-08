import { createHashRouter, redirect } from "react-router";

import PermissionLayout from "@/layout/permission";
import { GalleryPage } from "@/pages/gallery";
import { LanPage } from "@/pages/lan";
import { NotFoundPage } from "@/pages/not-found";
import { NotchPanelPage } from "@/pages/notch-panel";
import { NotesPage } from "@/pages/notes";
import { RecordingsPage } from "@/pages/recordings";
import { SettingsLayout } from "@/pages/settings";
import { AppearancePage } from "@/pages/settings/appearance";
import { ConfigurationPage } from "@/pages/settings/configuration";
import { LanSettingsPage } from "@/pages/settings/lan";
import { ModelConfigPage } from "@/pages/settings/models";
import { ShortcutsPage } from "@/pages/settings/shortcuts";

export const router = createHashRouter([
  { path: "/top-panel", Component: NotchPanelPage },
  {
    path: "/",
    Component: PermissionLayout,
    children: [
      { index: true, element: null },
      { path: "uploads", element: null },
      { path: "gallery", Component: GalleryPage },
      { path: "lan", Component: LanPage },
      { path: "notes", Component: NotesPage },
      { path: "recordings", Component: RecordingsPage },
      {
        path: "whiteboard",
        lazy: async () => ({
          Component: (await import("@/pages/whiteboard")).WhiteboardPage,
        }),
      },
      {
        path: "settings",
        Component: SettingsLayout,
        children: [
          {
            index: true,
            loader: () => redirect("/settings/appearance"),
          },
          { path: "appearance", Component: AppearancePage },
          { path: "configuration", Component: ConfigurationPage },
          { path: "shortcuts", Component: ShortcutsPage },
          { path: "lan", Component: LanSettingsPage },
          { path: "models", Component: ModelConfigPage },
          {
            path: "usage",
            lazy: async () => ({
              Component: (await import("@/pages/settings/usage")).UsagePage,
            }),
          },
        ],
      },
      { path: "*", Component: NotFoundPage },
    ],
  },
]);
