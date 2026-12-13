import type {
  GameplayNumericValueSet,
  GameplayNumericValueSets,
} from "./gameplayNumericValueSets.js";
import type { GameplayAllocation } from "./gameplayAllocation.js";
import { gameplayJoin, gameplayText } from "./gameplayAllocationCollections.js";

const hex = (value: number, width: number) =>
  `$${value
    .toString(16)
    .toUpperCase()
    .padStart(width / 4, "0")}`;
type Query = {
  owner: GameplayNumericValueSets;
  allocation?: GameplayAllocation | undefined;
};

function cube(set: GameplayNumericValueSet, query: Query) {
  let root = set.root,
    mask = 0,
    value = 0;
  while (root > 1) {
    query.allocation?.reserve(0, "numeric-value-text-cube");
    const node = query.owner.node(root)!;
    if (node.zero !== 0 && node.one !== 0) return null;
    const bit = 2 ** node.bit;
    mask |= bit;
    if (node.zero === 0) value |= bit;
    root = node.zero === 0 ? node.one : node.zero;
  }
  return { mask, value };
}

function graph(set: GameplayNumericValueSet, query: Query) {
  query.allocation?.reserve(512, "numeric-value-text-graph");
  const indices = new Map<number, number>(),
    records: { id: number; bit: number; zero: number; one: number }[] = [],
    pending = [set.root];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id < 2 || indices.has(id)) continue;
    query.allocation?.reserve(512, "numeric-value-text-decision");
    const node = query.owner.node(id)!;
    indices.set(id, records.length + 1);
    records.push({ id, ...node });
    pending.push(node.one, node.zero);
  }
  return { indices, records };
}

/** Choose between two complete representations by their actual decision/interval counts. */
function shortIntervals(
  set: GameplayNumericValueSet,
  decisions: number,
  query: Query,
): readonly { min: number; max: number }[] | null {
  query.allocation?.reserve(256, "numeric-value-text-interval-probe");
  const result: { min: number; max: number }[] = [];
  for (const interval of query.owner.intervals(set, query.allocation)) {
    if (result.length >= decisions) return null;
    query.allocation?.reserve(128, "numeric-value-text-interval");
    result.push(interval);
  }
  return result;
}

function detailed(
  label: string,
  set: GameplayNumericValueSet,
  query: Query,
): readonly string[] {
  const text = gameplayText(query.allocation, "numeric-value-text"),
    selected = graph(set, query),
    intervals = shortIntervals(set, selected.records.length, query);
  if (intervals !== null)
    return [
      text`${label}：${gameplayJoin(
        query.allocation,
        "numeric-value-text-ranges",
        intervals.map((part) =>
          part.min === part.max
            ? hex(part.min, set.width_bits)
            : text`[${hex(part.min, set.width_bits)}, ${hex(part.max, set.width_bits)}]`,
        ),
        " ∪ ",
      )}（共 ${set.cardinality} 个值）。`,
    ];
  const next = (id: number): string =>
      id === 0
        ? "不属于该集合"
        : id === 1
          ? "属于该集合"
          : text`${label}的子条件 ${selected.indices.get(id)!}`,
    lines = [
      text`${label}：共 ${set.cardinality} 个值，从${next(set.root)}检查；未检查的数值位不影响集合归属。`,
    ];
  for (const record of selected.records)
    lines.push(
      text`${label}的子条件 ${selected.indices.get(record.id)!}：旧值第 ${record.bit} 位为 0 时${next(record.zero)}，为 1 时${next(record.one)}。`,
    );
  return lines;
}

/** Describe a complete numeric set without expanding sparse words into every singleton. */
export function gameplayNumericValueLines(
  label: string,
  set: GameplayNumericValueSet,
  query: Query,
): readonly string[] {
  query.owner.contains(set, 0); // Authenticate the immutable set in its explicit numeric owner.
  query.allocation?.reserve(
    512 + label.length * 16,
    "numeric-value-text-lines",
  );
  const text = gameplayText(query.allocation, "numeric-value-text");
  if (set.cardinality === 0) return [text`${label}：空集。`];
  if (set.min === null || set.max === null)
    throw new TypeError("Nonempty numeric set lost its extrema");
  if (set.cardinality === 1)
    return [text`${label}：${hex(set.min, set.width_bits)}（1 个值）。`];
  if (set.cardinality === set.max - set.min + 1)
    return [
      text`${label}：[${hex(set.min, set.width_bits)}, ${hex(set.max, set.width_bits)}]（共 ${set.cardinality} 个值）。`,
    ];
  const pattern = cube(set, query);
  return pattern === null
    ? detailed(label, set, query)
    : [
        text`${label}：旧值 & ${hex(pattern.mask, set.width_bits)} = ${hex(pattern.value, set.width_bits)}（共 ${set.cardinality} 个值）。`,
      ];
}
