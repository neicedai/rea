import type { SnesFlowFacts, SnesStackByte } from "./snesControlFlow.js";
import type { SnesStackAccess } from "./snesDiscoveryStack.js";
import { snesStackOperation } from "./snesStackOperation.js";
import {
  SNES_REGISTER_BYTES,
  type SnesRegisterByte,
} from "./snesRegisterByte.js";
import { joinSnesRegisterAliases } from "./snesRegisterAliases.js";
import type { SnesValueRegister } from "./snesRegisterByte.js";
import { copySnesRegisterValueRelations } from "./snesValuePredicate.js";
import {
  readCurrentDomain,
  retainSnesCurrentValueDomains,
  type SnesCurrentValueFactor,
} from "./snesCurrentValueDomains.js";
import { projectCurrentValueDomains } from "./snesCurrentValueProjection.js";
import { snesProjectValueDomainByte } from "./snesValueDomain.js";

/** The original push owns its register tag; equal raw bits never select a source. */
export const savedSnesStackRegisterByte = (
  byte: SnesStackByte | undefined,
  memory: Pick<SnesStackAccess, "stackProducer">,
  state: number,
) => {
  if (
    byte === undefined ||
    byte.origin_state >= state ||
    byte.role !== "data" ||
    byte.frame_index !== null ||
    byte.register_source === undefined ||
    byte.register_identity === undefined
  )
    return null;
  const producer = memory.stackProducer?.(byte.origin_state);
  if (producer === undefined || producer.index !== byte.origin_state)
    return null;
  const field = byte.register_source;
  const register: SnesValueRegister =
    field === "dbr"
      ? "dbr"
      : field.startsWith("a_")
        ? "a"
        : field.startsWith("x_")
          ? "x"
          : field.startsWith("y_")
            ? "y"
            : "d";
  const expected =
    register === "a"
      ? "PHA"
      : register === "x"
        ? "PHX"
        : register === "y"
          ? "PHY"
          : register === "d"
            ? "PHD"
            : "PHB";
  if (producer.instruction.mnemonic !== expected) return null;
  const pushed = snesStackOperation(producer.instruction)?.count;
  if (
    (pushed !== 1 && pushed !== 2) ||
    (field.endsWith("high") && pushed !== 2)
  )
    return null;
  const identity = byte.register_identity;
  return { byte, producer, register, pushed, field, identity };
};

/** Each bus slot restores only its actual destination byte, independently of unowned neighbors. */
export const restoreSnesRegisterContinuity = (
  facts: SnesFlowFacts,
  before: SnesFlowFacts,
  pool: readonly SnesStackByte[],
  slots: readonly (number | null)[],
  memory: Pick<SnesStackAccess, "stackProducer" | "joinRegisterValues">,
  register: SnesValueRegister,
  count: 1 | 2 | null,
  state: number,
): void => {
  if (count === null) return;
  const identities = new Map(
    SNES_REGISTER_BYTES.filter(
      (field) =>
        !(field === register || field.startsWith(`${register}_`)) ||
        (register === "a" && count === 1 && field === "a_high"),
    ).flatMap((field) => {
      const value = before.register_continuity?.[field];
      return value === undefined ? [] : [[field, value] as const];
    }),
  );
  const destinations: readonly SnesRegisterByte[] =
    register === "dbr"
      ? ["dbr"]
      : [
          `${register}_low`,
          ...(count === 2 ? [`${register}_high` as const] : []),
        ];
  const copies: [SnesRegisterByte, SnesRegisterByte][] = [];
  const restoredValues: {
    source: NonNullable<ReturnType<typeof savedSnesStackRegisterByte>>;
    destination: SnesRegisterByte;
  }[] = [];
  for (const [position, destination] of destinations.entries()) {
    const slot = slots[position];
    const source = savedSnesStackRegisterByte(
      slot == null ? undefined : pool[slot],
      memory,
      state,
    );
    if (source !== null) {
      restoredValues.push({ source, destination });
      const from = SNES_REGISTER_BYTES.find((field) => {
        const identity = before.register_continuity?.[field];
        return (
          identity?.save_index === source.identity.save_index &&
          identity.register_byte === source.identity.register_byte
        );
      });
      if (from !== undefined) copies.push([from, destination]);
      identities.set(destination, source.identity);
      if (facts.register_continuity !== undefined)
        facts.register_continuity = {
          ...facts.register_continuity,
          [destination]: source.identity,
        };
    }
  }
  const pairs: [SnesRegisterByte, SnesRegisterByte][] = [];
  for (const [field, identity] of identities)
    for (const [other, value] of identities)
      if (
        SNES_REGISTER_BYTES.indexOf(other) <
          SNES_REGISTER_BYTES.indexOf(field) &&
        identity.save_index === value.save_index &&
        identity.register_byte === value.register_byte
      )
        pairs.push([field, other]);
  if (memory.joinRegisterValues !== undefined)
    memory.joinRegisterValues(facts, pairs);
  else {
    // Legacy pure callers have no memory owner: retain no unsupported mixed
    // bridge when authentic register equality would require a RAM-class union.
    if (pairs.length !== 0) delete facts.register_ram_aliases;
    joinSnesRegisterAliases(facts, pairs);
  }
  // The original bus-owned saved byte can restore a current predicate carrier,
  // including the destination's own pre-pull identity. It grants no frame credit.
  copySnesRegisterValueRelations(
    facts,
    before,
    copies,
    count === 1 && (register === "x" || register === "y")
      ? [`${register}_low`, `${register}_high`]
      : destinations,
  );
  // A real still-owned saved data byte owns its source-state value knowledge
  // even after its last current register carrier was replaced. P alone never
  // supplies a data byte or recreates a current value identity.
  const producers = new Map(
    restoredValues.map(({ source }) => [
      source.producer.index,
      source.producer,
    ]),
  );
  for (const producer of producers.values()) {
    const captured = { ...producer.facts };
    retainSnesCurrentValueDomains(
      captured,
      projectCurrentValueDomains(
        producer.facts,
        producer.instruction.context_before,
      ),
    );
    const target = (field: SnesRegisterByte): SnesRegisterByte | undefined => {
      const original = producer.facts.register_aliases?.[field] ?? field;
      const own = restoredValues.find(
        ({ source }) =>
          source.producer.index === producer.index &&
          (producer.facts.register_aliases?.[source.field] ?? source.field) ===
            original,
      );
      const expected =
        own?.source.identity ?? producer.facts.register_continuity?.[field];
      if (own !== undefined) return own.destination;
      if (expected === undefined) return undefined;
      return SNES_REGISTER_BYTES.find((candidate) => {
        const current = facts.register_continuity?.[candidate];
        return (
          current?.save_index === expected.save_index &&
          current.register_byte === expected.register_byte
        );
      });
    };
    const domains: SnesCurrentValueFactor[] = [];
    for (const factor of captured.current_value_domains ?? []) {
      const a = target(factor.fields[0]),
        b = factor.fields.length === 1 ? undefined : target(factor.fields[1]!);
      if (a === undefined && b === undefined) continue;
      if (factor.fields.length === 1)
        domains.push({
          fields: [a!],
          domain: readCurrentDomain(captured, factor.fields),
        });
      else if (a !== undefined && b !== undefined)
        domains.push({
          fields: [a, b],
          domain: readCurrentDomain(captured, factor.fields),
        });
      else
        domains.push({
          fields: [a ?? b!],
          domain: snesProjectValueDomainByte(
            readCurrentDomain(captured, factor.fields),
            a === undefined ? 1 : 0,
          ),
        });
    }
    retainSnesCurrentValueDomains(facts, domains);
  }
};
