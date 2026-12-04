import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const api = process.env.API_PROXY || "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  resolve: { dedupe: ["@solana/web3.js", "@anchor-lang/core", "@solana/spl-token", "buffer"] },
  server: { host: "127.0.0.1", port: 5173, proxy: { "/api": api } },
  preview: { host: "127.0.0.1", port: 4173, proxy: { "/api": api } },
  build: { chunkSizeWarningLimit: 1800, target: "es2022" },
});
