const fields = ["y", "tile-index", "attributes", "x"] as const;

export const nesOamDestinationMask = (address: number): 227 | 255 =>
  (address & 3) === 2 ? 227 : 255;
export const nesOamField = (address: number): (typeof fields)[number] =>
  fields[address & 3]!;

/** Physical OAM byte format; a source-page offset alone does not select a field. */
export function nesOamByteLayout(address: number): {
  sprite_index: number;
  field: (typeof fields)[number];
  destination_mask: 227 | 255;
} {
  return {
    sprite_index: Math.floor(address / 4),
    field: nesOamField(address),
    destination_mask: nesOamDestinationMask(address),
  };
}
