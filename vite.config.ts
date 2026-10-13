import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  if (mode === "toy" && !/^https:\/\/[^/]+\/?$/.test(env.VITE_API_ORIGIN ?? "")) {
    throw new Error("Toy 构建需要设置 VITE_API_ORIGIN 为现有后端的 HTTPS 地址");
  }
  return { base: "./", build: { outDir: mode === "toy" ? "dist-toy" : "dist" } };
});
