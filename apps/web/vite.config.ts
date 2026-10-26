import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: { output: { manualChunks: { three: ["three"], r3f: ["@react-three/fiber", "@react-three/drei"] } } },
  },
  server: { port: 5173, proxy: { "/api": "http://localhost:4000", "/uploads": "http://localhost:4000" } },
});
