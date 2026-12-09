import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Static build → any HTTPS host (cPanel / Cloudflare Pages). base "./" so it works from any path.
export default defineConfig({ plugins: [react()], base: "./", build: { target: "es2020", sourcemap: false } });
