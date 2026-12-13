import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Writes a periodic report, then behaves by mode:
// - "cooperative": stays alive; SIGTERM prints a line, writes a final report
//   and exits cleanly.
// - "ignoring": stays alive and swallows SIGTERM and SIGINT, so only SIGKILL
//   ends the process.
// - "exits": exits on its own at once.
// - "descendant": cooperates while leaving a SIGTERM-ignoring child in its group for owned cleanup.
// An optional third argument is the exit code a cooperative finalizer uses.
const [mode, directory, finalExitCode = "0"] = process.argv.slice(2);

if (mode === "ignoring") {
  process.on("SIGHUP", () => undefined);
  process.on("SIGTERM", () => {
    writeFileSync(join(directory, "sigterm-received"), "received");
  });
  process.on("SIGINT", () => undefined);
} else {
  process.on("SIGTERM", () => {
    writeFileSync(join(directory, "sigterm-received"), "received");
    process.stdout.write("finalized\n");
    writeFileSync(
      join(directory, "final.json"),
      JSON.stringify({ phase: "final" }),
    );
    process.exit(Number(finalExitCode));
  });
}

if (mode === "descendant") {
  const childDirectory = join(directory, "descendant");
  mkdirSync(childDirectory);
  spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "ignoring", childDirectory],
    { stdio: "ignore" },
  );
}

setInterval(() => undefined, 1_000);

// The PID is a readiness witness: signal handlers, lifetime and the initial
// report must exist before an observer can act on it. Synchronous filesystem
// work must not leave a published PID with the default SIGTERM disposition.
writeFileSync(
  join(directory, "periodic.json"),
  JSON.stringify({ phase: "periodic" }),
);
writeFileSync(join(directory, "pid.txt"), String(process.pid));

if (mode === "exits") process.exit(0);
