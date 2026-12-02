import { createHashRouter, redirect } from "react-router";

import { AppLayout } from "@/layout";
import { GalleryPage } from "@/pages/gallery";
import { NotFoundPage } from "@/pages/not-found";
import { NotchPanelPage } from "@/pages/notch-panel";
import { NotesPage } from "@/pages/notes";
import { RecordingsPage } from "@/pages/recordings";
import { SettingsLayout } from "@/pages/settings";
import { AppearancePage } from "@/pages/settings/appearance";
import { ConfigurationPage } from "@/pages/settings/configuration";
import { ModelConfigPage } from "@/pages/settings/models";
import { UsagePage } from "@/pages/settings/usage";

export const router = createHashRouter([
  { path: "/top-panel", Component: NotchPanelPage },
  {
    path: "/",
    Component: AppLayout,
    children: [
      { index: true, element: null },
      { path: "gallery", Component: GalleryPage },
      { path: "notes", Component: NotesPage },
      { path: "recordings", Component: RecordingsPage },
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
          { path: "models", Component: ModelConfigPage },
          { path: "usage", Component: UsagePage },
        ],
      },
      { path: "*", Component: NotFoundPage },
    ],
  },
]);
