import process from "node:process";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

const host = process.env.TAURI_DEV_HOST;

function hideWhiteboardContentLinkIcons() {
  const contentOrigin = JSON.stringify("https://arrodes.invalid/");
  const drawLink =
    /([\w$]+)\.link(?=\s*&&\s*![\w$]+\.selectedElementIds\[\1\.id\])/;
  const hitLink =
    /!([\w$]+)\.link(?=\s*\|\|\s*[\w$]+\.selectedElementIds\[\1\.id\])/;

  return {
    name: "arrodes-whiteboard-content-links",
    transform(code: string, id: string) {
      if (
        !id.includes("/@excalidraw/excalidraw/dist/") ||
        !code.includes("regularLink:") ||
        !code.includes("elementLink:")
      )
        return;

      // Excalidraw 0.18.1 needs the link to render an embed and has no
      // separate setting for its canvas link icon or its click target.
      if (!drawLink.test(code) || !hitLink.test(code)) {
        throw new Error(
          "The Excalidraw link renderer changed. Check the whiteboard content link transform.",
        );
      }
      return code
        .replace(
          drawLink,
          (_, element: string) =>
            `${element}.link && !${element}.link.startsWith(${contentOrigin})`,
        )
        .replace(
          hitLink,
          (_, element: string) =>
            `!${element}.link || ${element}.link.startsWith(${contentOrigin})`,
        );
    },
  };
}

export default defineConfig({
  plugins: [
    hideWhiteboardContentLinkIcons(),
    react(),
    tailwindcss(),
    viteStaticCopy({
      targets: [
        {
          src: "node_modules/@excalidraw/excalidraw/dist/prod/fonts",
          dest: "excalidraw",
          rename: { stripBase: 5 },
        },
      ],
    }),
  ],
  optimizeDeps: {
    rolldownOptions: { plugins: [hideWhiteboardContentLinkIcons()] },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
