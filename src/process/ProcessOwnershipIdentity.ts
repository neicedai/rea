import { matchesOwnedProcessCommand } from "./ProcessCommandIdentity.js";
import type {
  OwnedProcessGroup,
  ProcessOwnershipHost,
  ProcessTableEntry,
} from "./ProcessOwnership.js";

/** Compare a live launcher against the identity committed at process launch. */
export const launcherIdentityFailure = async (
  launcher: ProcessTableEntry,
  ownership: OwnedProcessGroup,
  host: ProcessOwnershipHost,
): Promise<string | null> => {
  if (launcher.processGroupId !== ownership.processGroupId)
    return "owned launcher process-group identity did not match";
  if (
    ownership.expectedParentPid !== undefined &&
    launcher.parentPid !== ownership.expectedParentPid
  )
    return "owned launcher parent identity did not match";
  if (ownership.expectedCommand === undefined) return null;
  let command = launcher.command;
  if (typeof command !== "string") {
    if (host.processByPid === undefined)
      return "owned launcher command identity is unavailable";
    let detailed: ProcessTableEntry | undefined;
    try {
      detailed = await host.processByPid(launcher.pid);
    } catch (cause: unknown) {
      return `owned launcher command identity could not be inspected: ${cause instanceof Error ? cause.message : String(cause)}`;
    }
    if (detailed === undefined)
      return "owned launcher exited during command inspection";
    if (
      detailed.pid !== launcher.pid ||
      detailed.parentPid !== launcher.parentPid ||
      detailed.processGroupId !== launcher.processGroupId ||
      (launcher.uid !== undefined && detailed.uid !== launcher.uid) ||
      detailed.state.startsWith("Z")
    )
      return "owned launcher identity changed during command inspection";
    command = detailed.command;
  }
  if (typeof command !== "string")
    return "owned launcher command identity is unavailable";
  if (!matchesOwnedProcessCommand(command, ownership.expectedCommand))
    return `owned launcher command identity did not match (observed=${command}; expected=${ownership.expectedCommand})`;
  return null;
};
