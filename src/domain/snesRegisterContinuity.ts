import { z } from "zod";
import type { SnesFlowFacts, SnesStackByte } from "./snesControlFlow.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import {
  snesRegisterAliasFields,
  overwriteSnesRegisterAliases,
  copySnesRegisterAliases,
  type SnesRegisterAliases,
} from "./snesRegisterAliases.js";

const index = z.number().int().nonnegative();
export const snesRegisterIdentitySchema = z.strictObject({
  save_index: index,
  register_byte: z.enum(SNES_REGISTER_BYTES),
});
export const snesRegisterContinuitySchema = z
  .strictObject({
    head: index,
    floor: index,
    a_low: snesRegisterIdentitySchema.exactOptional(),
    a_high: snesRegisterIdentitySchema.exactOptional(),
    x_low: snesRegisterIdentitySchema.exactOptional(),
    x_high: snesRegisterIdentitySchema.exactOptional(),
    y_low: snesRegisterIdentitySchema.exactOptional(),
    y_high: snesRegisterIdentitySchema.exactOptional(),
    d_low: snesRegisterIdentitySchema.exactOptional(),
    d_high: snesRegisterIdentitySchema.exactOptional(),
    dbr: snesRegisterIdentitySchema.exactOptional(),
  })
  .superRefine((value, ctx) => {
    if (value.floor > value.head)
      ctx.addIssue({
        code: "custom",
        path: ["floor"],
        message:
          "The oldest owned register/status save must precede its newest save.",
      });
  })
  .describe(
    "Fixed-size register-byte value identities while original register or P saves remain owned. Head/floor bound the newest/oldest owned value save. Each optional identity names an original save and its source register byte; independent register bytes at the same P save remain distinct, while proved copies share the first captured class identity. Executed writes retire affected identities; explicit transfers and original owned register pulls can restore them. Historical identities can outlive their source byte only as value proofs captured by a remaining save, never as stack/frame ownership. No record remains after its last owned value save is consumed or overwritten. Equal bits or masks grant no identity.",
  );
export type SnesRegisterContinuity = z.infer<
  typeof snesRegisterContinuitySchema
>;

export const snesRegisterContinuityKey = (
  value: SnesRegisterContinuity | undefined,
) =>
  value === undefined
    ? null
    : [
        value.head,
        value.floor,
        ...SNES_REGISTER_BYTES.map((field) => {
          const source = value[field];
          return source === undefined
            ? null
            : [source.save_index, source.register_byte];
        }),
      ];

export const snesSavedRegisterFields = (
  byte: Pick<SnesStackByte, "status_context" | "register_source">,
): readonly SnesRegisterByte[] =>
  byte.status_context !== null
    ? SNES_REGISTER_BYTES
    : byte.register_source === undefined
      ? []
      : [byte.register_source];

export const pushSnesRegisterContinuity = (
  current: SnesRegisterContinuity | undefined,
  index: number,
  fields: readonly SnesRegisterByte[],
  aliases?: SnesRegisterAliases,
): SnesRegisterContinuity => {
  const next: SnesRegisterContinuity = {
    ...current,
    head: index,
    floor: current?.floor ?? index,
  };
  for (const field of fields) {
    const members = snesRegisterAliasFields(aliases, field);
    const value = members
      .map((member) => next[member])
      .find((value) => value !== undefined) ?? {
      save_index: index,
      register_byte: field,
    };
    for (const member of members) next[member] = value;
  }
  return next;
};

export const retainSnesRegisterContinuity = (
  current: SnesRegisterContinuity | undefined,
  head: number | undefined,
  floor: number | undefined,
): SnesRegisterContinuity | undefined =>
  current === undefined || head === undefined || floor === undefined
    ? undefined
    : { ...current, head, floor };

export const popSnesRegisterContinuity = (
  facts: SnesFlowFacts,
  byte: SnesStackByte,
): void => {
  const current = facts.register_continuity;
  if (current?.head !== byte.index) return;
  const parent = byte.register_parent_index;
  if (parent === undefined || parent < current.floor)
    delete facts.register_continuity;
  else facts.register_continuity = { ...current, head: parent };
};

/** Knowledge refinement never executes a value write. */
export const invalidateSnesRegisterContinuity = (
  facts: SnesFlowFacts,
  ...fields: SnesRegisterByte[]
): void => {
  overwriteSnesRegisterAliases(facts, fields);
  if (facts.register_continuity === undefined) return;
  const next = { ...facts.register_continuity };
  for (const field of fields) delete next[field];
  facts.register_continuity = next;
};

export const copySnesRegisterContinuity = (
  facts: SnesFlowFacts,
  source: SnesFlowFacts,
  fields: readonly (readonly [SnesRegisterByte, SnesRegisterByte])[],
  written: readonly SnesRegisterByte[],
): void => {
  copySnesRegisterAliases(facts, source, fields, written);
  if (facts.register_continuity === undefined) return;
  const next = { ...facts.register_continuity };
  for (const [from, to] of fields) {
    const value = source.register_continuity?.[from];
    if (value === undefined) delete next[to];
    else next[to] = value;
  }
  facts.register_continuity = next;
};

export type SnesRegisterIdentity = z.infer<typeof snesRegisterIdentitySchema>;
/** A P save captures every current register class in canonical byte order. */
export const snesStatusValueIdentity = (
  source: Pick<SnesFlowFacts, "register_continuity" | "register_aliases">,
  status: number,
  field: SnesRegisterByte,
): SnesRegisterIdentity => {
  const members = snesRegisterAliasFields(source.register_aliases, field);
  return (
    members
      .map((member) => source.register_continuity?.[member])
      .find((value) => value !== undefined) ?? {
      save_index: status,
      register_byte: members[0]!,
    }
  );
};
