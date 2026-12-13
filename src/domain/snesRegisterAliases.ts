import { z } from "zod";
import type { SnesFlowFacts } from "./snesControlFlow.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import {
  copySnesCurrentValueDomains,
  joinSnesCurrentValueDomains,
} from "./snesCurrentValueDomains.js";

const member = z.enum(SNES_REGISTER_BYTES).exactOptional();
export const snesRegisterAliasesSchema = z
  .strictObject({
    a_low: member,
    a_high: member,
    x_low: member,
    x_high: member,
    y_low: member,
    y_high: member,
    d_low: member,
    d_high: member,
    dbr: member,
  })
  .superRefine((aliases, ctx) => {
    if (Object.keys(aliases).length === 0)
      ctx.addIssue({
        code: "custom",
        message: "An empty register equality relation must be omitted.",
      });
    for (const field of SNES_REGISTER_BYTES) {
      const representative = aliases[field];
      if (
        representative !== undefined &&
        (SNES_REGISTER_BYTES.indexOf(representative) >=
          SNES_REGISTER_BYTES.indexOf(field) ||
          aliases[representative] !== undefined)
      )
        ctx.addIssue({
          code: "custom",
          path: [field],
          message:
            "A copied-byte class must name its earliest member directly, without chains or self references.",
        });
    }
  })
  .describe(
    "Finite equality classes of current physical register bytes, established by explicit transfers, original owned register pulls or guaranteed copies of actual RAM operand reads. Each nonrepresentative byte names its earliest member in A.low/A.high/X.low/X.high/Y.low/Y.high/D.low/D.high/DBR order. Omission means independent bytes. Actual value writes detach only their destinations. Equal unknown masks do not establish a class. These current-value facts survive stack-resource retirement and grant no stack/frame identity.",
  );
export type SnesRegisterAliases = z.infer<typeof snesRegisterAliasesSchema>;
const ramMember = z.number().int().min(0).max(0x1ffff).exactOptional();
export const snesRegisterRamAliasesSchema = z
  .strictObject({
    a_low: ramMember,
    a_high: ramMember,
    x_low: ramMember,
    x_high: ramMember,
    y_low: ramMember,
    y_high: ramMember,
    d_low: ramMember,
    d_high: ramMember,
    dbr: ramMember,
  })
  .superRefine((bridges, ctx) => {
    if (Object.keys(bridges).length === 0)
      ctx.addIssue({
        code: "custom",
        message: "Empty current register/RAM bridges must be omitted.",
      });
  })
  .describe(
    "Current byte-value bridges from the earliest register member of a copied-byte class to the least physical WRAM member of that class. The selected RAM version owns the RAM-only partition. These are actual value-copy relations, independent of known-bit writers, saved P and protected stack/frame identity. Actual writes detach their destinations; equality of partial masks establishes no bridge.",
  );
export type SnesRegisterRamAliases = z.infer<
  typeof snesRegisterRamAliasesSchema
>;
export const snesRegisterRamAliasesKey = (
  bridges: SnesRegisterRamAliases | undefined,
) =>
  bridges === undefined
    ? null
    : SNES_REGISTER_BYTES.map((field) => bridges[field] ?? null);
type Facts = Pick<
  SnesFlowFacts,
  "register_aliases" | "register_ram_aliases" | "current_value_domains"
>;
export const snesRegisterAliasesKey = (
  aliases: SnesRegisterAliases | undefined,
) =>
  aliases === undefined
    ? null
    : SNES_REGISTER_BYTES.map((field) => aliases[field] ?? field);
export const snesRegisterAliasFields = (
  aliases: SnesRegisterAliases | undefined,
  field: SnesRegisterByte,
): readonly SnesRegisterByte[] => {
  const representative = aliases?.[field] ?? field;
  return SNES_REGISTER_BYTES.filter(
    (other) => (aliases?.[other] ?? other) === representative,
  );
};
const labelsOf = (aliases: SnesRegisterAliases | undefined) =>
  SNES_REGISTER_BYTES.map((field) =>
    SNES_REGISTER_BYTES.indexOf(aliases?.[field] ?? field),
  );
const assign = (
  facts: Facts,
  labels: readonly number[],
  bridges?: readonly (number | undefined)[],
) => {
  const first = new Map<number, SnesRegisterByte>(),
    aliases: SnesRegisterAliases = {};
  for (const [i, field] of SNES_REGISTER_BYTES.entries()) {
    const label = labels[i]!,
      representative = first.get(label);
    if (representative === undefined) first.set(label, field);
    else aliases[field] = representative;
  }
  if (Object.keys(aliases).length === 0) delete facts.register_aliases;
  else facts.register_aliases = aliases;
  if (bridges !== undefined) {
    const next: SnesRegisterRamAliases = {},
      seen = new Set<number>();
    for (const [i, field] of SNES_REGISTER_BYTES.entries()) {
      const label = labels[i]!;
      if (seen.has(label)) continue;
      seen.add(label);
      const bridge = labels.flatMap((other, position) =>
        other === label && bridges[position] !== undefined
          ? [bridges[position]!]
          : [],
      )[0];
      if (bridge !== undefined) next[field] = bridge;
    }
    if (Object.keys(next).length === 0) delete facts.register_ram_aliases;
    else facts.register_ram_aliases = next;
  }
};
const bridgeLabels = (facts: Facts) =>
  SNES_REGISTER_BYTES.map((field) =>
    snesRegisterAliasFields(facts.register_aliases, field)
      .map((member) => facts.register_ram_aliases?.[member])
      .find((value) => value !== undefined),
  );
export const overwriteSnesRegisterAliases = (
  facts: Facts,
  fields: readonly SnesRegisterByte[],
): void => {
  if (
    facts.register_aliases === undefined &&
    facts.register_ram_aliases === undefined &&
    facts.current_value_domains === undefined
  )
    return;
  const before = { ...facts };
  const labels = labelsOf(facts.register_aliases),
    bridges = bridgeLabels(facts);
  for (const field of fields) {
    const i = SNES_REGISTER_BYTES.indexOf(field);
    labels[i] = 9 + i;
    bridges[i] = undefined;
  }
  assign(facts, labels, bridges);
  copySnesCurrentValueDomains(facts, before, [], fields);
};
/** All sources use the pre-instruction partition, including simultaneous swaps. */
export const copySnesRegisterAliases = (
  facts: Facts,
  source: Facts,
  copies: readonly (readonly [SnesRegisterByte, SnesRegisterByte])[],
  written: readonly SnesRegisterByte[],
): void => {
  const domainSource = { ...source };
  const original = labelsOf(source.register_aliases),
    labels = [...original],
    originalBridges = bridgeLabels(source),
    bridges = [...originalBridges];
  for (const field of written) {
    const i = SNES_REGISTER_BYTES.indexOf(field);
    labels[i] = 9 + i;
    bridges[i] = undefined;
  }
  for (const [from, to] of copies) {
    labels[SNES_REGISTER_BYTES.indexOf(to)] =
      original[SNES_REGISTER_BYTES.indexOf(from)]!;
    bridges[SNES_REGISTER_BYTES.indexOf(to)] =
      originalBridges[SNES_REGISTER_BYTES.indexOf(from)];
  }
  assign(facts, labels, bridges);
  copySnesCurrentValueDomains(facts, domainSource, copies, written);
};
export const joinSnesRegisterAliases = (
  facts: Facts,
  pairs: readonly (readonly [SnesRegisterByte, SnesRegisterByte])[],
): void => {
  const before = { ...facts };
  const labels = labelsOf(facts.register_aliases);
  for (const [a, b] of pairs) {
    const from = labels[SNES_REGISTER_BYTES.indexOf(a)]!,
      to = labels[SNES_REGISTER_BYTES.indexOf(b)]!;
    if (from !== to)
      for (let i = 0; i < labels.length; i++)
        if (labels[i] === from) labels[i] = to;
  }
  assign(facts, labels);
  joinSnesCurrentValueDomains(facts, before);
};
