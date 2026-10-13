import { build } from "esbuild";
import { mkdir, writeFile, readFile, chmod, cp, rm } from "node:fs/promises";

const dir = "output/cloudbase/karuta-api";
await mkdir(dir, { recursive: true });
await rm(`${dir}/audio`, { recursive: true, force: true });
await cp("public/audio", `${dir}/audio`, { recursive: true });
await build({ entryPoints: ["cloudbase/index.ts"], bundle: true, platform: "node",
  target: "node18", format: "cjs", outfile: `${dir}/index.js`, external: ["@cloudbase/node-sdk"] });
await build({ entryPoints: ["cloudbase/server.ts"], bundle: true, platform: "node",
  target: "node18", format: "cjs", outfile: `${dir}/server.js`, external: ["@cloudbase/node-sdk"] });
await writeFile(`${dir}/scf_bootstrap`, "#!/bin/bash\nexec /var/lang/node20/bin/node /var/user/server.js\n");
await chmod(`${dir}/scf_bootstrap`, 0o755);
const pkg = JSON.parse(await readFile("package.json", "utf8"));
await writeFile(`${dir}/package.json`, JSON.stringify({ name: "karuta-api", private: true,
  main: "index.js", dependencies: { "@cloudbase/node-sdk": pkg.dependencies["@cloudbase/node-sdk"] },
  overrides: pkg.overrides }, null, 2));
console.log(`CloudBase function ready: ${dir} (handler: index.main)`);
await build({ entryPoints: ["cloudbase/local.ts"], bundle: true, platform: "node",
  target: "node18", format: "cjs", outfile: "output/cloudbase/local.cjs", external: ["@cloudbase/node-sdk"] });
