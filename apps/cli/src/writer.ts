import { execFile } from "node:child_process";
import { CliError } from "./session";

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
