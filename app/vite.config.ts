import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  resolve: { dedupe: ["@solana/web3.js", "@anchor-lang/core", "@solana/spl-token", "buffer"] },
  server: { host: "127.0.0.1", port: 5173, proxy: { "/api": "http://localhost:8787" } },
  build: { chunkSizeWarningLimit: 1800, target: "es2022" },
});
