import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export class CliError extends Error {
  constructor(
    message: string,
    readonly status = 1,
    readonly code = "INVALID_ARGUMENT",
  ) {
    super(message);
  }
}

export type Session = {
  origin: string;
  clientId: string;
  access: string;
  refresh: string;
  expires: number;
};

export function origin(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw new CliError("Use an HTTPS origin or an HTTP loopback address.");
  return url.origin;
}

export function privateFile<T>(directory: string, filename: string) {
  const file = join(directory, filename);

  function checkDirectory() {
    const dir = lstatSync(directory, { throwIfNoEntry: false });
    if (
      dir &&
      (!dir.isDirectory() || dir.mode & 0o077 || dir.uid !== process.getuid?.())
    )
      throw new CliError(
        "Use a private Neatseo configuration directory (mode 700).",
      );
  }
  function load(): T | undefined {
    checkDirectory();
    const stats = lstatSync(file, { throwIfNoEntry: false });
    if (!stats) return undefined;
    if (
      !stats.isFile() ||
      stats.mode & 0o077 ||
      stats.uid !== process.getuid?.()
    )
      throw new CliError("Use a private Neatseo session file (mode 600).");
    return JSON.parse(readFileSync(file, "utf8")) as T;
  }
  function save(session: T) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkDirectory();
    const temp = file + "." + crypto.randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(session), { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  return {
    load,
    save,
    remove: () => {
      checkDirectory();
      rmSync(file, { force: true });
    },
  };
}

export function credentials(directory: string, filename = "session.json") {
  const storage = privateFile<Session>(directory, filename);
  function read(): Session {
    const data = storage.load();
    if (!data)
      throw new CliError(
        "Sign in with neatseo login first.",
        3,
        "SIGN_IN_REQUIRED",
      );
    if (
      !data ||
      typeof data.origin !== "string" ||
      origin(data.origin) !== data.origin ||
      !Number.isFinite(data.expires) ||
      ![data.access, data.refresh, data.clientId].every(
        (v) => typeof v === "string" && v,
      )
    )
      throw new CliError("Invalid session. Run neatseo login again.", 3, "INVALID_SESSION");
    return data;
  }
  return {
    read,
    save: storage.save,
    remove: storage.remove,
    exists: () => !!storage.load(),
  };
}
export const directory =
  Bun.env.NEATSEO_CONFIG_DIR || join(homedir(), ".config", "neatseo");
export const store = credentials(directory);
export type Storage = typeof store;
