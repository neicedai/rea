import { z } from "zod";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import type { SnesRegisterAliases } from "./snesRegisterAliases.js";
import type { SnesBits } from "./snesByteBits.js";
import {
  snesValueDomainSchema,
  snesUniversalValueDomain,
  snesIntersectValueDomains,
  snesProjectValueDomainByte,
  snesLiftValueDomainByte,
  snesSwapValueDomain,
  snesDiagonalValueDomain,
  snesLiftDiagonalValueDomain,
  snesValueDomainKey,
  snesValueDomainFromBits,
  type SnesValueDomain,
} from "./snesValueDomain.js";

const field = z.enum(SNES_REGISTER_BYTES);
const fields = z.union([
  z.tuple([field]).meta({ minItems: 1, maxItems: 1 }),
  z.tuple([field, field]).meta({ minItems: 2, maxItems: 2 }),
]);
const factor = z.strictObject({ fields, domain: snesValueDomainSchema });
export type SnesCurrentValueFactor = z.infer<typeof factor>;
const order = (value: SnesRegisterByte) => SNES_REGISTER_BYTES.indexOf(value);
const compare = (a: SnesCurrentValueFactor, b: SnesCurrentValueFactor) =>
  order(a.fields[0]) - order(b.fields[0]) ||
  a.fields.length - b.fields.length ||
  order(a.fields[1] ?? a.fields[0]) - order(b.fields[1] ?? b.fields[0]);
const same = (a: readonly SnesRegisterByte[], b: readonly SnesRegisterByte[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);
export const snesCurrentValueDomainsSchema = z
  .array(factor)
  .min(1)
  .max(45)
  .superRefine((value, ctx) => {
    for (const [i, entry] of value.entries()) {
      if (
        entry.domain.width !== (entry.fields.length === 1 ? 8 : 16) ||
        entry.domain.root === 1 ||
        (entry.fields.length === 2 &&
          order(entry.fields[0]) >= order(entry.fields[1]!)) ||
        (i !== 0 && compare(value[i - 1]!, entry) >= 0)
      )
        ctx.addIssue({
          code: "custom",
          path: [i],
          message:
            "Current domains use canonical distinct byte-class coordinates, matching finite width, ordered unique factors and omitted universal facts.",
        });
    }
  })
  .describe(
    "Entailed current byte-value sets independent of P. At most nine unary and thirty-six distinct current register-byte-class pairs survive. Executed writes detach their destinations; actual copies and owned saved data can restore value knowledge. Origins, equal masks, saved P and historical RAM writers grant no current byte or frame identity. The selected register_aliases partition is the sole equality owner.",
  );
export type SnesCurrentValueFacts = {
  register_aliases?: SnesRegisterAliases;
  current_value_domains?: SnesCurrentValueFactor[];
};
const representative = (
  facts: SnesCurrentValueFacts,
  source: SnesRegisterByte,
) => facts.register_aliases?.[source] ?? source;
const canonical = (
  facts: SnesCurrentValueFacts,
  source: SnesCurrentValueFactor["fields"],
  domain: SnesValueDomain,
): SnesCurrentValueFactor => {
  const a = representative(facts, source[0]);
  if (source.length === 1) return { fields: [a], domain };
  const b = representative(facts, source[1]!);
  if (a === b) return { fields: [a], domain: snesDiagonalValueDomain(domain) };
  return order(a) < order(b)
    ? { fields: [a, b], domain }
    : { fields: [b, a], domain: snesSwapValueDomain(domain) };
};
const put = (facts: SnesCurrentValueFacts, value: SnesCurrentValueFactor) => {
  const entry = canonical(facts, value.fields, value.domain);
  const old = facts.current_value_domains?.find((other) =>
    same(other.fields, entry.fields),
  );
  if (old !== undefined)
    entry.domain = snesIntersectValueDomains(old.domain, entry.domain);
  const next = (facts.current_value_domains ?? []).filter(
    (other) => !same(other.fields, entry.fields),
  );
  if (entry.domain.root !== 1) next.push(entry);
  next.sort(compare);
  if (next.length === 0) delete facts.current_value_domains;
  else facts.current_value_domains = next;
  return entry.domain.root !== 0;
};
/** Intersect already entailed value facts without executing a register write. */
export const retainSnesCurrentValueDomains = (
  facts: SnesCurrentValueFacts,
  domains: readonly SnesCurrentValueFactor[],
): boolean => {
  let possible = true;
  for (const entry of domains) possible = put(facts, entry) && possible;
  return possible;
};
/** Remove only value sets already entailed by independently materialized byte facts. */
export const normalizeSnesCurrentValueDomains = (
  facts: SnesCurrentValueFacts,
  raw: Record<SnesRegisterByte, SnesBits>,
): void => {
  const domains = facts.current_value_domains;
  if (domains === undefined) return;
  const retained: SnesCurrentValueFactor[] = [];
  for (const entry of domains) {
    const low = raw[entry.fields[0]],
      high = entry.fields.length === 1 ? undefined : raw[entry.fields[1]!],
      cube = snesValueDomainFromBits(entry.domain.width, {
        known_mask: low.known_mask | ((high?.known_mask ?? 0) << 8),
        value: low.value | ((high?.value ?? 0) << 8),
      }),
      domain = snesIntersectValueDomains(entry.domain, cube);
    if (snesValueDomainKey(domain) !== snesValueDomainKey(cube))
      retained.push({ fields: entry.fields, domain });
  }
  if (retained.length === 0) delete facts.current_value_domains;
  else facts.current_value_domains = retained;
};
export const snesCurrentValueDomainsKey = (
  domains: readonly SnesCurrentValueFactor[] | undefined,
) =>
  domains?.map((entry) => [entry.fields, snesValueDomainKey(entry.domain)]) ??
  null;

/** Query only actual current byte classes. Other factor coordinates are existential. */
export const readCurrentDomain = (
  facts: SnesCurrentValueFacts,
  source: SnesCurrentValueFactor["fields"],
): SnesValueDomain => {
  const query = source.map((value) => representative(facts, value));
  const width = source.length === 1 ? 8 : 16;
  let domain =
    width === 16 && query[0] === query[1]
      ? snesLiftDiagonalValueDomain(snesUniversalValueDomain(8))
      : snesUniversalValueDomain(width);
  for (const entry of facts.current_value_domains ?? []) {
    const positions = entry.fields.map((value) => query.indexOf(value));
    if (positions.every((position) => position < 0)) continue;
    let selected: SnesValueDomain;
    if (
      entry.fields.length === 2 &&
      positions.every((position) => position >= 0)
    )
      selected =
        positions[0] === 0 ? entry.domain : snesSwapValueDomain(entry.domain);
    else {
      const index = positions.findIndex((position) => position >= 0);
      const byte =
        entry.fields.length === 1
          ? entry.domain
          : snesProjectValueDomainByte(entry.domain, index === 0 ? 0 : 1);
      selected =
        width === 8
          ? byte
          : snesLiftValueDomainByte(byte, positions[index] === 0 ? 0 : 1);
    }
    domain = snesIntersectValueDomains(domain, selected);
  }
  return domain;
};
const rebind = (
  facts: SnesCurrentValueFacts,
  before: SnesCurrentValueFacts,
  target: (source: SnesRegisterByte) => SnesRegisterByte | undefined,
) => {
  delete facts.current_value_domains;
  for (const entry of before.current_value_domains ?? []) {
    const a = target(entry.fields[0]);
    const b = entry.fields.length === 1 ? undefined : target(entry.fields[1]!);
    if (a === undefined && b === undefined) continue;
    if (entry.fields.length === 1)
      put(facts, { fields: [a!], domain: entry.domain });
    else if (a !== undefined && b !== undefined)
      put(facts, { fields: [a, b], domain: entry.domain });
    else
      put(facts, {
        fields: [a ?? b!],
        domain: snesProjectValueDomainByte(
          entry.domain,
          a === undefined ? 1 : 0,
        ),
      });
  }
};
/** Sources use the pre-instruction partition, including simultaneous swaps. */
export const copySnesCurrentValueDomains = (
  facts: SnesCurrentValueFacts,
  before: SnesCurrentValueFacts,
  copies: readonly (readonly [SnesRegisterByte, SnesRegisterByte])[],
  written: readonly SnesRegisterByte[],
): void =>
  rebind(facts, before, (source) =>
    SNES_REGISTER_BYTES.find((destination) => {
      const copied = copies.find(([, to]) => to === destination)?.[0];
      const from =
        copied ?? (written.includes(destination) ? undefined : destination);
      return from !== undefined && representative(before, from) === source;
    }),
  );
/** The caller has already proved the joined bytes equal through an actual copy. */
export const joinSnesCurrentValueDomains = (
  facts: SnesCurrentValueFacts,
  before: SnesCurrentValueFacts,
): void => rebind(facts, before, (source) => representative(facts, source));

type RegisterImage = {
  register: "a" | "x" | "y";
  narrow: boolean;
  input_domain: SnesValueDomain;
  output_domain: SnesValueDomain;
};
export type SnesRegisterImageProjection = {
  oldCopyPair: (
    input: SnesValueDomain,
    output: 0 | 1,
    original: 0 | 1,
  ) => SnesValueDomain;
  externalPair: (
    input: SnesValueDomain,
    position: 0 | 1,
    pair: SnesValueDomain,
  ) => SnesValueDomain | null;
};
/** Install a real unary result after its destinations have detached. Old
 * current copies remain old values; pair images use the same original word.
 * This never restores register continuity, RAM bridges or protected identity.
 */
export const bindSnesCurrentRegisterImage = (
  facts: SnesCurrentValueFacts,
  before: SnesCurrentValueFacts,
  image: RegisterImage,
  projection: SnesRegisterImageProjection,
): boolean => {
  const fields = [`${image.register}_low`, `${image.register}_high`] as const,
    written =
      image.register === "a" && image.narrow ? [fields[0]] : [...fields],
    survivor = (field: SnesRegisterByte) =>
      SNES_REGISTER_BYTES.find(
        (candidate) =>
          !written.includes(candidate as (typeof written)[number]) &&
          representative(before, candidate) === representative(before, field),
      ),
    factors: SnesCurrentValueFactor[] = [
      { fields: [...fields], domain: image.output_domain },
    ];
  for (const [position, source] of fields.entries()) {
    const retained = survivor(source);
    if (retained === undefined) continue;
    for (const [output, destination] of fields.entries()) {
      if (retained === destination) continue;
      factors.push({
        fields: [destination, retained],
        domain: projection.oldCopyPair(
          image.input_domain,
          output === 0 ? 0 : 1,
          position === 0 ? 0 : 1,
        ),
      });
    }
  }
  for (const [position, source] of fields.entries()) {
    if (!written.includes(source as (typeof written)[number])) continue;
    for (const entry of before.current_value_domains ?? []) {
      if (entry.fields.length !== 2) continue;
      const selected = entry.fields.findIndex(
        (field) => representative(before, source) === field,
      );
      if (selected < 0) continue;
      const other = entry.fields[selected === 0 ? 1 : 0]!;
      // Input-word copies were mapped above without losing carry correlation.
      if (fields.some((field) => representative(before, field) === other))
        continue;
      const retained = survivor(other);
      if (retained === undefined) continue;
      const pair = snesIntersectValueDomains(
        readCurrentDomain(before, [source, retained]),
        snesLiftValueDomainByte(
          snesProjectValueDomainByte(
            image.input_domain,
            position === 0 ? 0 : 1,
          ),
          0,
        ),
      );
      const domain = projection.externalPair(
        image.input_domain,
        position === 0 ? 0 : 1,
        pair,
      );
      if (domain !== null) factors.push({ fields: [source, retained], domain });
    }
  }
  return retainSnesCurrentValueDomains(facts, factors);
};
