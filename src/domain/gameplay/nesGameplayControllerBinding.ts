import type { NesCodePath } from "../nesCodeTrace.js";
import type { NesControllerCpuRead } from "../nesControllers.js";
import type { GameplayInputBinding } from "./cartridgeGameplay.js";

type Read = NesCodePath["instructions"][number]["data_reads"][number];
type Origin = Read["mapper_origins"][number];
type Standard = NesControllerCpuRead["source"];
type Held = Omit<Extract<Origin, { kind: "held-controller" }>, "byte_index">;
type Port = GameplayInputBinding["port"];
const buttons = [
  "A",
  "B",
  "Select",
  "Start",
  "Up",
  "Down",
  "Left",
  "Right",
] as const;

function consistentPort(source: Standard, port: Port): boolean {
  return (
    source.port === port &&
    source.live.origin.port === port &&
    source.serial_reports.every(
      ({ origin }) =>
        origin.port === port &&
        (origin.kind !== "latch-write" || origin.buttons_origin.port === port),
    )
  );
}
function buttonFor(source: Standard): GameplayInputBinding["button"] | null {
  if (source.strobe === true) return "A";
  const position = source.serial_reports[0]?.position;
  if (
    position === undefined ||
    position < 0 ||
    position >= buttons.length ||
    !source.serial_reports.every((report) => report.position === position)
  )
    return null;
  // An unknown strobe admits live A as well as every low-strobe report.
  if (source.strobe === null && position !== 0) return null;
  return buttons[position] ?? null;
}
function sourceReferences(source: Standard, ref: string): string[] {
  return [
    ref,
    `${ref}/port`,
    `${ref}/strobe`,
    `${ref}/live`,
    `${ref}/live/origin`,
    `${ref}/serial_reports`,
    ...source.serial_reports.flatMap((report, index) => {
      const selected = `${ref}/serial_reports/${index}`;
      return [
        selected,
        `${selected}/position`,
        `${selected}/origin`,
        ...(report.origin.kind === "latch-write"
          ? [`${selected}/origin/buttons_origin`]
          : []),
      ];
    }),
  ];
}
function selectedSource(
  origin: Origin,
  address: 0x4016 | 0x4017,
  ref: string,
): {
  source: Standard;
  ref: string;
  refs: string[];
} | null {
  const refs = [ref];
  let source: Standard | Held;
  if (origin.kind === "cpu-io") {
    const device = origin.device_source;
    if (
      origin.operation !== "controller" ||
      device === null ||
      (device.kind !== "standard-controller" &&
        device.kind !== "held-controller")
    )
      return null;
    refs.push(`${ref}/operation`, `${ref}/device_source`);
    ref = `${ref}/device_source`;
    source = device;
  } else if (
    origin.kind === "standard-controller" ||
    origin.kind === "held-controller"
  )
    source = origin;
  else return null;
  if (source.kind === "held-controller") {
    if (source.address !== address || source.held.source === null) return null;
    refs.push(
      ref,
      `${ref}/address`,
      `${ref}/held`,
      `${ref}/held/pin_value`,
      `${ref}/held/cycle_index`,
      `${ref}/held/source`,
    );
    ref = `${ref}/held/source`;
    source = source.held.source;
  }
  return { source, ref, refs };
}

/** A conditional serial-position identity, independent of sampled byte values. */
export function nesGameplayControllerBinding(
  read: Read,
  accessRef: string,
): GameplayInputBinding | null {
  if (
    (read.address !== 0x4016 && read.address !== 0x4017) ||
    read.file_offset !== null ||
    read.ram_origins.length !== 0 ||
    read.mapper_origins.length !== 1
  )
    return null;
  const origin = read.mapper_origins[0]!;
  if (origin.byte_index !== 0) return null;
  const selected = selectedSource(
      origin,
      read.address,
      `${accessRef}/mapper_origins/0`,
    ),
    port = read.address === 0x4016 ? 1 : 2;
  if (selected === null || !consistentPort(selected.source, port)) return null;
  const button = buttonFor(selected.source);
  return button === null
    ? null
    : {
        access_ref: accessRef,
        model: "standard-controllers",
        port,
        button,
        mask: 1,
        qualification: "conditional-trace-sample",
        source_refs: [
          ...new Set([
            accessRef,
            ...selected.refs,
            ...sourceReferences(selected.source, selected.ref),
          ]),
        ],
      };
}
