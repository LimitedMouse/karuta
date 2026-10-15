import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  if (mode === "toy" && !/^https:\/\/[^/]+\/?$/.test(env.VITE_API_ORIGIN ?? "")) {
    throw new Error("Toy 构建需要设置 VITE_API_ORIGIN 为现有后端的 HTTPS 地址");
  }
  return { base: "./", define: mode === "practice" || mode === "practice-toy" ? {
    "import.meta.env.MODE": JSON.stringify("practice"),
    "import.meta.env.VITE_API_ORIGIN": JSON.stringify(""),
    "import.meta.env.VITE_TRANSPORT": JSON.stringify("local"),
  } : {}, build: { outDir: mode === "toy" ? "dist-toy" : mode === "practice-toy" ? "dist-practice-toy" : mode === "practice" ? "dist-practice" : "dist" } };
});
