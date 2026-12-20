import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react()],
  server: {
    proxy: {
      "/health": "http://localhost:3000",
      "/api": { target: "http://localhost:3000", changeOrigin: false, ws: true },
    },
  },
});
