import { z } from "zod";
import { nesControllerButtonsEventSchema } from "./nesControllers.js";

export const nesControllerUpdatesLimitations =
  "Optional controller_updates supplies ordered caller button-state assumptions at exact before_instruction_index and expected_address anchors. Nonempty sequences require initial_controllers standard-controllers. Updates at one position retain their order, including repeated ports, and select one expected address. A matching group is staged after pending boundary DMA and automatic interrupt handling, before opcode fetch, and commits only with that containing instruction. An address mismatch stops before the whole group without searching for a later matching address. controller_updates coverage retains applied original indices and relative mapper event indices, attempted unapplied frontier indices, and the exact pending original array range. Stopped attempts never change committed held state. Each exploration path replays the sequence independently. Omission leaves the field absent; an explicit empty sequence remains explicit. These updates add no CPU/device clocks, frames, wall-clock timing, captured input, physical presses or observed gameplay.";

const index = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** An ordered caller assumption before one exact committed-instruction position. */
export const nesControllerUpdateSchema = z.strictObject({
  before_instruction_index: index,
  expected_address: z.number().int().min(0).max(65535),
  port: nesControllerButtonsEventSchema.shape.port,
  buttons: nesControllerButtonsEventSchema.shape.buttons,
});
export type NesControllerUpdate = z.infer<typeof nesControllerUpdateSchema>;

/** Repeated ports retain their explicit order; one instruction group names one actual PC. */
export const nesControllerUpdatesSchema = z
  .array(nesControllerUpdateSchema)
  .superRefine((updates, context) => {
    for (let position = 1; position < updates.length; position++) {
      const previous = updates[position - 1]!,
        current = updates[position]!;
      if (current.before_instruction_index < previous.before_instruction_index)
        context.addIssue({
          code: "custom",
          path: [position, "before_instruction_index"],
          message:
            "Controller updates must retain nondecreasing instruction positions.",
        });
      if (
        current.before_instruction_index ===
          previous.before_instruction_index &&
        current.expected_address !== previous.expected_address
      )
        context.addIssue({
          code: "custom",
          path: [position, "expected_address"],
          message:
            "All controller updates at one instruction position must select the same expected address.",
        });
    }
  });

const application = z.strictObject({
  update_index: index,
  before_instruction_index: index,
  mapper_event_index: index,
});
const attempted = application.omit({ mapper_event_index: true });

/** Original request indices distinguish committed events, one attempted group and pending rows. */
export const nesControllerUpdatesTraceSchema = z
  .strictObject({
    applied: z.array(application),
    frontier: z.array(attempted),
    pending: z.strictObject({ start: index, count: index }),
  })
  .superRefine((trace, context) => {
    for (const [position, item] of trace.applied.entries()) {
      const previous = trace.applied[position - 1];
      if (item.update_index !== position)
        context.addIssue({
          code: "custom",
          path: ["applied", position, "update_index"],
          message:
            "Applied controller updates must retain the exact original request prefix.",
        });
      if (
        previous !== undefined &&
        (item.before_instruction_index < previous.before_instruction_index ||
          item.mapper_event_index <= previous.mapper_event_index)
      )
        context.addIssue({
          code: "custom",
          path: ["applied", position],
          message:
            "Applied controller updates must follow original instruction and mapper-event order.",
        });
    }
    const frontierPoint = trace.frontier[0]?.before_instruction_index,
      lastApplied = trace.applied.at(-1)?.before_instruction_index;
    for (const [position, item] of trace.frontier.entries()) {
      if (
        item.update_index !== trace.applied.length + position ||
        item.before_instruction_index !== frontierPoint ||
        (lastApplied !== undefined &&
          item.before_instruction_index <= lastApplied)
      )
        context.addIssue({
          code: "custom",
          path: ["frontier", position],
          message:
            "The unapplied frontier must retain the next complete instruction group in original request order.",
        });
    }
    if (
      trace.pending.start !== trace.applied.length + trace.frontier.length ||
      trace.pending.count > Number.MAX_SAFE_INTEGER - trace.pending.start
    )
      context.addIssue({
        code: "custom",
        path: ["pending"],
        message:
          "Pending controller updates must retain the remaining safe original request range.",
      });
  });
export type NesControllerUpdatesTrace = z.infer<
  typeof nesControllerUpdatesTraceSchema
>;
