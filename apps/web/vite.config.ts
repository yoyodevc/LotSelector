import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1200,
    // No manual chunks: three.js and React Three Fiber stay inside the lazily loaded map chunk,
    // so the landing page and the admin never download them.
  },
  // demo mode has no API to talk to: models and thumbnails come from public/
  server: { port: 5173, proxy: process.env.VITE_DEMO === "true" ? undefined : { "/api": "http://localhost:4000", "/uploads": "http://localhost:4000" } },
});
