import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? "http://localhost:3001";

export default defineConfig({
  plugins: [react()],
  define: { __API_URL__: JSON.stringify(process.env.VITE_API_URL ?? "") },
  server: {
    proxy: {
      "/api": {
        target: apiProxyTarget
      }
    }
  }
});
