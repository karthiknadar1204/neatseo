import { chmod, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version, dependencies } from "../package.json";
import { packageManager } from "../../../package.json";
import { dependencies as shared } from "../../../packages/contracts/package.json";

const minimum = packageManager.split("@")[1]!;
const engine = ">=" + minimum;
const root = resolve(import.meta.dir, "..");
const dist = join(root, "dist");
const file = "neatseo-" + version + ".tgz";
const pack = await mkdtemp(join(tmpdir(), "neatseo-package-"));
const name = "neatseo";
async function notices(folder: string, deps: Record<string, string>) {
  const files = [];
  for (const [dependency, pin] of Object.entries(deps)) {
    if (pin.startsWith("workspace:")) continue;
    const dir = join(folder, "node_modules", dependency);
    const license = (await readdir(dir)).find((f) =>
      /^license(\.md|\.txt)?$/i.test(f),
    );
    if (!license) throw new Error("Missing package license for " + dependency);
    files.push(
      dependency +
        " " +
        pin +
        "\n" +
        (await Bun.file(join(dir, license)).text()),
    );
  }
  return files;
}
try {
  await mkdir(dist, { recursive: true });
  const build = await Bun.build({
    entrypoints: [join(root, "src/index.ts")],
    target: "bun",
    packages: "bundle",
    env: "disable",
    sourcemap: "none",
  });
  if (!build.success || build.outputs.length !== 1)
    throw new AggregateError(build.logs, "Expected a single bundled CLI.");
  const script = await build.outputs[0]!.text();
  if (!script.startsWith("#!/usr/bin/env bun\n"))
    throw new Error("The entry point requires a Bun shebang.");
  const executable = join(pack, "neatseo.js");
  await Bun.write(
    executable,
    script.replace(
      "#!/usr/bin/env bun\n",
      "#!/usr/bin/env bun\nif (!Bun.semver.satisfies(Bun.version, " +
        JSON.stringify(engine) +
        ")) { console.error('Neatseo requires Bun " +
        engine +
        ".'); process.exit(1); }\n",
    ),
  );
  await chmod(executable, 0o755);
  const licenses = [
    ...(await notices(root, dependencies)),
    ...(await notices(resolve(root, "../../packages/contracts"), shared)),
  ];
  await Bun.write(
    join(pack, "THIRD-PARTY-LICENSES.txt"),
    licenses.join("\n\n"),
  );
  const meta = {
    name,
    version,
    private: true,
    type: "module",
    bin: { neatseo: "./neatseo.js" },
    engines: { bun: engine },
    os: ["darwin", "linux", "win32"],
    files: ["neatseo.js", "THIRD-PARTY-LICENSES.txt"],
  };
  await Bun.write(
    join(pack, "package.json"),
    JSON.stringify(meta, null, 2) + "\n",
  );
  const result = Bun.spawn(
    [
      process.execPath,
      "pm",
      "pack",
      "--ignore-scripts",
      "--quiet",
      "--filename",
      join(dist, file),
    ],
    { cwd: pack, stdout: "ignore", stderr: "inherit" },
  );
  if ((await result.exited) !== 0) throw new Error("Package creation failed.");
  const digest = new Bun.CryptoHasher("sha256")
    .update(await Bun.file(join(dist, file)).arrayBuffer())
    .digest("hex");
  await Bun.write(join(dist, file + ".sha256"), digest + "  " + file + "\n");
  console.log(
    JSON.stringify(
      {
        archive: join(dist, file),
        sha256: digest,
        version,
        requires: "Bun " + engine,
        platforms: meta.os,
        installOrUpgrade: "bun add -g " + JSON.stringify(join(dist, file)),
        verify: "neatseo --version",
        remove: "bun remove -g " + name,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(pack, { force: true, recursive: true });
}
