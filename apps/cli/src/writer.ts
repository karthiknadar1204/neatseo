import { execFile } from "node:child_process";
import { CliError, directory, privateFile } from "./session";

type Adapter = { name: string; command: string[] };
const adapters = privateFile<{ active: string | null; programs: Adapter[] }>(
  directory,
  "writer-adapters.json",
);

function loadAdapters() {
  const config = adapters.load() ?? { active: null, programs: [] };
  if (
    !Array.isArray(config.programs) ||
    config.programs.some(p => !p || typeof p.name !== "string" ||
      !Array.isArray(p.command) || !p.command.length ||
      p.command.some(arg => typeof arg !== "string"))
  ) throw new CliError("Invalid writer configuration.");
  return config;
}

export function configureWriter(args: string[], separator: boolean) {
  const { active, programs } = loadAdapters();
  const [action, name, executable, ...params] = args;
  const summary = (selected: string | null, list: Adapter[]) => ({
    active: selected,
    adapters: list.map(p => p.name),
  });
  if (action === "list" && args.length === 1) return summary(active, programs);
  if (!name?.trim() || name.length > 120) throw new CliError("Choose a writer adapter name.");
  const others = programs.filter(p => p.name !== name);
  if (action === "set") {
    if (!separator || !executable)
      throw new CliError("Use config writer set <name> -- <executable> [arguments].");
    const resolved = Bun.which(executable);
    if (!resolved) throw new CliError("Writer executable not found.");
    const saved = [...others, { name, command: [resolved, ...params] }];
    adapters.save({ active: name, programs: saved });
    return summary(name, saved);
  }
  if (args.length !== 2 || (action !== "remove" && action !== "use"))
    throw new CliError("Choose config writer list, set, use or remove.");
  if (others.length === programs.length) throw new CliError("Unknown writer adapter.");
  const saved = action === "remove" ? others : programs;
  const selected = action === "use" ? name : active === name ? null : active;
  adapters.save({ active: selected, programs: saved });
  return summary(selected, saved);
}

export function writerCommand(name: string | undefined) {
  const config = loadAdapters();
  const program = config.programs.find(p => p.name === (name ?? config.active));
  if (!program)
    throw new CliError("Choose a configured adapter with --adapter <name> or use writer -- <executable>.");
  return program.command;
}

type Task = { id: string; expiresAt: string; task: unknown };

export function answer(task: Task, command: string[]) {
  const remaining = Date.parse(task.expiresAt) - Date.now();
  if (!Number.isFinite(remaining) || remaining < 1000)
    throw new CliError("The task has expired.");
  return new Promise<string>((resolve, reject) => {
    const program = execFile(
      command[0]!,
      command.slice(1),
      {
        encoding: "utf8",
        timeout: Math.min(remaining, 15 * 60_000),
        maxBuffer: 600_000,
        killSignal: "SIGKILL",
        env: {
          PATH: Bun.env.PATH,
          HOME: Bun.env.HOME,
          LANG: Bun.env.LANG,
        },
      },
      (err, out) => {
        if (err)
          return reject(
            new CliError(
              "The writer failed or timed out. No answer was submitted.",
            ),
          );
        const text = out.trim();
        if (!text || text.length > 150_000)
          return reject(
            new CliError("The writer returned an empty or oversized answer."),
          );
        resolve(text);
      },
    );
    program.stdin!.on("error", () =>
      reject(new CliError("The writer did not accept its task.")),
    );
    program.stdin!.end(JSON.stringify(task) + "\n");
  });
}

export async function writer(
  command: string[],
  watch: boolean,
  call: (command: string, input: string) => Promise<unknown>,
) {
  do {
    const tasks = (await call("get_writer_tasks", "{}")) as Task[];
    if (!tasks.length) {
      if (!watch) return console.log(JSON.stringify({ status: "idle" }));
      await Bun.sleep(60_000);
      continue;
    }
    for (const task of tasks) {
      const text = await answer(task, command);
      if (Date.parse(task.expiresAt) <= Date.now())
        throw new CliError("The task expired while writing.");
      const { status } = (await call(
        "submit_writer_task",
        JSON.stringify({ id: task.id, text }),
      )) as { status: string };
      console.log(JSON.stringify({ id: task.id, status }));
      if (status === "failed" || (status === "retry" && !watch))
        throw new CliError("The article needs a corrected answer.");
    }
    if (watch) await Bun.sleep(5000);
  } while (watch);
}
