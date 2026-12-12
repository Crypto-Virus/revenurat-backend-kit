import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

function run(cmd: string[]) {
  const r = Bun.spawnSync(cmd, { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString()}${r.stdout.toString()}`);
}

// Installs from GitHub run dist/ as committed (nothing builds at install), so it
// must be the build of src/. The same steps as package.json "build", into a temp dir.
test("dist/ is a fresh build of src/", () => {
  const out = mkdtempSync(join(tmpdir(), "revenurat-backend-kit-dist-"));
  try {
    run([join(root, "node_modules/.bin/tsc"), "-p", "tsconfig.build.json", "--outDir", out]);
    run([process.execPath, "build", "src/index.ts", "--format=cjs", "--target=node", `--outfile=${join(out, "index.cjs")}`]);
    const built = readdirSync(out).sort();
    expect(readdirSync(join(root, "dist")).sort()).toEqual(built);
    for (const f of built) {
      expect({ f, text: readFileSync(join(root, "dist", f), "utf8") }).toEqual({ f, text: readFileSync(join(out, f), "utf8") });
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 60_000);
