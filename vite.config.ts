import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";

const mobileHost = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), {
    name: "local-archive-worker",
    configureServer(server) {
      server.middlewares.use("/archive", (request, response, next) => {
        const file = request.url?.slice(1);
        if (file !== "worker-bundle.js" && file !== "libarchive.wasm") return next();
        response.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        response.end(readFileSync("node_modules/libarchive.js/dist/" + file));
      });
    },
    generateBundle() {
      for (const file of ["worker-bundle.js", "libarchive.wasm"])
        this.emitFile({type:"asset",fileName:"archive/" + file,source:readFileSync("node_modules/libarchive.js/dist/" + file)});
    },
  }],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: mobileHost || undefined,
    hmr: mobileHost ? { protocol: "ws", host: mobileHost, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_"],
});
