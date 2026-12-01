import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";

import { initializeTheme } from "@/lib/theme";
import { router } from "@/router";

if (router.state.location.pathname !== "/top-panel") {
  initializeTheme();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
