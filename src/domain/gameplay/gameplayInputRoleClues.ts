import type {
  CartridgeGameplayReport,
  GameplayAccess,
} from "./cartridgeGameplay.js";
import type {
  GameplayAddressSelection,
  GameplayValueByte,
} from "./gameplayValueProvenance.js";
import type { GameplayInputDataClue } from "./gameplayInputDataClues.js";
import type { GameplayMemoryFlow } from "./gameplayMemoryFlow.js";
import type {
  GameplayInputRoleContext,
  GameplayInputRoleView,
  GameplayInputViewRole,
} from "./gameplayInputRoleViews.js";
import {
  gameplayInputRoleViewClaims,
  gameplayInputRoleViewMatches,
} from "./gameplayInputRoleViews.js";
import { projectGameplayInputDataClues } from "./gameplayInputDataClues.js";
import { gameplayReferences } from "./gameplayAllocation.js";
import { gameplayReferenceValues } from "./gameplayAllocationCollections.js";
import { gameplayValueId } from "./gameplayValueProvenanceGraph.js";
import { gameplayValueByteInputs } from "./gameplayValueByteInputs.js";
import { gameplayAddressSelectionIndexSources } from "./gameplayAddressSelectionIndex.js";
import { gameplayAddressSelectionId } from "./gameplayAddressSelectionGraph.js";
import { gameplayAddressSelectionInScope } from "./gameplayAddressSelectionNarrative.js";
import { gameplayInputLayoutUseMatches } from "./gameplayExplanation.js";

export type { GameplayInputRoleView } from "./gameplayInputRoleViews.js";
type Common = {
  views: readonly GameplayInputRoleView[];
  source_refs: readonly string[];
};
export type GameplayInputRole =
  | GameplayInputViewRole
  | (Common &
      (
        | { kind: "data"; detail: GameplayInputDataClue }
        | {
            kind: "address";
            selection: GameplayAddressSelection;
            path: readonly GameplayValueByte[];
            pointer_flow: GameplayMemoryFlow | null;
          }
        | { kind: "unknown" }
      ));
export type GameplayInputRoleClue = {
  input: CartridgeGameplayReport["input_candidates"][number];
  read: GameplayAccess;
  mask: number | null;
  /** False means the role proves no exact mask; null must not borrow a whole-byte label. */
  mask_known: boolean;
  roles: readonly GameplayInputRole[];
  layouts: readonly {
    view: GameplayInputRoleView;
    part: GameplayInputRoleView["query"]["owner"]["inputs_and_guards"][number];
  }[];
  source_refs: readonly string[];
};
type Building = Omit<
  GameplayInputRoleClue,
  "roles" | "layouts" | "source_refs"
> & {
  roles: GameplayInputRole[];
  layouts: GameplayInputRoleClue["layouts"][number][];
  identities: Map<
    GameplayInputRole["kind"],
    Map<object, Map<object | null, number>>
  >;
};
type Trail = { source: GameplayValueByte; next: Trail | null };
function identity(role: GameplayInputRole): readonly [object, object | null] {
  switch (role.kind) {
    case "condition":
      return [role.rule, role.subject];
    case "gate":
      return [role.control.packet, role.subject];
    case "region":
      return [role.relation, role.subject];
    case "history":
      return [role.packet ?? role.rule, role.subject];
    case "association":
      return [role.use, null];
    case "address":
      return [role.selection, role.pointer_flow ?? role.path[0] ?? null];
    case "data":
      return [
        role.detail.kind === "register"
          ? role.detail.register_input
          : role.detail.link,
        null,
      ];
    case "unknown":
      return [role, null];
  }
}

class InputRoles {
  readonly allocation;
  readonly cards: Map<string, Map<number | null | "unknown", Building>>;
  readonly views: GameplayInputRoleView[];
  constructor(readonly query: GameplayInputRoleContext) {
    this.allocation = query.allocation ?? query.labels.allocation;
    this.allocation?.reserve(
      768 + query.views.length * 256,
      "input-role-clues",
    );
    this.cards = new Map();
    this.views = query.views.filter((view) =>
      gameplayInputRoleViewMatches(view, query),
    );
  }
  read(reference: string) {
    const read = this.query.index.accesses.get(reference),
      input = this.query.index.inputs.get(reference);
    return read?.kind === "read" &&
      read.purpose === "data" &&
      read.source_ref === reference &&
      input?.access_ref === reference &&
      input.point_id === read.point_id &&
      this.query.scope.has(read.point_id)
      ? { read, input }
      : null;
  }
  add(
    reference: string,
    mask: number | null,
    known: boolean,
    role: GameplayInputRole,
  ) {
    const original = this.read(reference);
    if (original === null) return;
    let masks = this.cards.get(reference);
    if (masks === undefined) {
      this.allocation?.reserve(
        256 + reference.length * 2,
        "input-role-read-key",
      );
      masks = new Map();
      this.cards.set(reference, masks);
    }
    const key = known ? mask : "unknown";
    let card = masks.get(key);
    if (card === undefined) {
      this.allocation?.reserve(512, "input-role-mask");
      card = {
        ...original,
        mask,
        mask_known: known,
        roles: [],
        layouts: [],
        identities: new Map(),
      };
      masks.set(key, card);
    }
    this.retain(card, role);
  }
  retain(card: Building, role: GameplayInputRole) {
    this.allocation?.reserve(512 + role.views.length * 128, "input-role-entry");
    const [primary, secondary] = identity(role),
      byKind =
        card.identities.get(role.kind) ??
        new Map<object, Map<object | null, number>>(),
      byRelated = byKind.get(primary) ?? new Map<object | null, number>(),
      position = byRelated.get(secondary);
    card.identities.set(role.kind, byKind);
    byKind.set(primary, byRelated);
    if (position === undefined) {
      byRelated.set(secondary, card.roles.length);
      card.roles.push(role);
      return;
    }
    const original = card.roles[position]!;
    this.allocation?.reserve(
      192 + (original.views.length + role.views.length) * 128,
      "input-role-merged-views",
    );
    const views = [...original.views];
    for (const view of role.views)
      if (
        !views.some(
          (previous) =>
            previous.query.owner === view.query.owner &&
            previous.position === view.position,
        )
      )
        views.push(view);
    const retained = {
      ...original,
      views,
      source_refs: gameplayReferences(
        this.allocation,
        "input-role-merged-proof",
        original.source_refs,
        role.source_refs,
      ),
    };
    if (retained.kind === "condition" && role.kind === "condition") {
      this.allocation?.reserve(
        128 + (retained.candidates.length + role.candidates.length) * 128,
        "input-role-merged-candidates",
      );
      retained.candidates = [
        ...new Set([...retained.candidates, ...role.candidates]),
      ];
    }
    card.roles[position] = retained;
  }
  path(tail: Trail): GameplayValueByte[] {
    this.allocation?.reserve(128, "input-role-address-path");
    const path: GameplayValueByte[] = [];
    for (
      let cursor: Trail | null = tail;
      cursor !== null;
      cursor = cursor.next
    ) {
      this.allocation?.reserve(64, "input-role-address-path-slot");
      path.push(cursor.source);
    }
    return path.reverse();
  }
  addressSource(
    selection: GameplayAddressSelection,
    source: GameplayValueByte,
    flow: GameplayMemoryFlow | null,
    views: readonly GameplayInputRoleView[],
  ) {
    this.allocation?.reserve(384, "input-role-address-walk");
    const work: Trail[] = [{ source, next: null }],
      seen = new Map<string, Set<number>>();
    while (work.length > 0) {
      const trail = work.pop()!,
        byte = trail.source;
      if (seen.get(byte.node_id)?.has(byte.byte_position)) continue;
      this.allocation?.reserve(
        256 + byte.node_id.length * 2,
        "input-role-address-node",
      );
      const slots = seen.get(byte.node_id) ?? new Set<number>();
      slots.add(byte.byte_position);
      seen.set(byte.node_id, slots);
      const node = this.query.index.values.get(
        gameplayValueId(byte.node_id, this.allocation),
      );
      if (
        node === undefined ||
        !this.query.scope.has(node.point_id) ||
        (node.width_bits === 8 && byte.byte_position !== 0)
      )
        continue;
      if (
        node.kind === "read" &&
        this.read(node.read_ref)?.read.point_id === node.point_id
      ) {
        const path = this.path(trail),
          source_refs = gameplayReferences(
            this.allocation,
            "input-role-address-proof",
            selection.source_refs,
            flow?.source_refs ?? [],
            gameplayReferenceValues(
              path,
              (part) =>
                this.query.index.values.get(
                  gameplayValueId(part.node_id, this.allocation),
                )?.source_refs ?? [],
            ),
          );
        this.add(node.read_ref, null, false, {
          kind: "address",
          selection,
          path,
          pointer_flow: flow,
          views,
          source_refs,
        });
      }
      for (const input of gameplayValueByteInputs(node, byte.byte_position)) {
        this.allocation?.reserve(128, "input-role-address-frame");
        work.push({ source: input, next: trail });
      }
    }
  }
  addresses(data: readonly GameplayInputDataClue[]) {
    for (const selection of this.query.index.address_selections.values()) {
      if (
        !this.query.clues.value_provenance?.address_selections?.includes(
          selection,
        ) ||
        !gameplayAddressSelectionInScope(selection, {
          labels: this.query.labels,
          accesses: this.query.index.accesses,
          scope: this.query.scope,
          node: (id) =>
            this.query.index.values.get(gameplayValueId(id, this.allocation)),
        })
      )
        continue;
      const id = gameplayAddressSelectionId(selection.id, this.allocation);
      this.allocation?.reserve(
        128 + this.views.length * 64,
        "input-role-address-views",
      );
      const views = this.views.filter((view) =>
        view.query.owner.state_changes.some(
          (part) =>
            part.mechanic_node_ids.includes(id) &&
            this.query.statements.includes(part.statement),
        ),
      );
      for (const source of gameplayAddressSelectionIndexSources(selection))
        if (source !== null) this.addressSource(selection, source, null, views);
      if (selection.addressing_mode !== "indirect") continue;
      this.pointers(selection, data, views);
    }
  }
  pointers(
    selection: Extract<
      GameplayAddressSelection,
      { addressing_mode: "indirect" }
    >,
    data: readonly GameplayInputDataClue[],
    views: readonly GameplayInputRoleView[],
  ) {
    for (const pointer of selection.pointer.reads) {
      const flow = pointer.flow;
      if (
        flow === null ||
        !this.query.scope.has(flow.write_point_id) ||
        !this.query.scope.has(flow.read_point_id)
      )
        continue;
      this.pointerSources(selection, flow, views);
      for (const detail of data)
        if (
          detail.kind !== "register" &&
          detail.write.source_ref === flow.write_ref &&
          detail.write.point_id === flow.write_point_id
        )
          this.add(detail.input_ref, detail.mask, true, {
            kind: "address",
            selection,
            path: [],
            pointer_flow: flow,
            views,
            source_refs: gameplayReferences(
              this.allocation,
              "input-role-pointer-proof",
              selection.source_refs,
              flow.source_refs,
              detail.source_refs,
            ),
          });
    }
  }
  pointerSources(
    selection: GameplayAddressSelection,
    flow: GameplayMemoryFlow,
    views: readonly GameplayInputRoleView[],
  ) {
    for (const store of this.query.index.value_stores?.get(
      flow.write_point_id,
    ) ?? []) {
      if (store.point_id !== flow.write_point_id) continue;
      for (const binding of store.writes)
        if (binding.write_ref === flow.write_ref)
          this.addressSource(selection, binding.source, flow, views);
    }
  }

  associations() {
    for (const view of this.views)
      for (const use of view.query.owner.input_uses) {
        const cards = this.cards.get(use.access_ref);
        if (cards !== undefined && this.classified(cards, view, use.mask))
          continue;
        this.add(use.access_ref, use.mask, true, {
          kind: "association",
          use,
          views: [view],
          source_refs: use.source_refs,
        });
      }
  }
  classified(
    cards: ReadonlyMap<number | null | "unknown", Building>,
    view: GameplayInputRoleView,
    mask: number | null,
  ) {
    const card = cards.get(mask);
    return (
      card !== undefined &&
      card.mask_known &&
      card.roles.some((role) => role.views.includes(view))
    );
  }

  layouts(card: Building) {
    if (!card.mask_known) return;
    for (const view of this.views)
      for (const part of view.query.owner.inputs_and_guards) {
        const layout = part.input_layout;
        if (
          layout?.access_ref !== card.read.source_ref ||
          layout.mask !== card.mask ||
          part.basis !== "hardware-layout-hypothesis" ||
          !this.query.statements.includes(part.statement) ||
          part.statement.input_layout === undefined ||
          !gameplayInputLayoutUseMatches(layout, part.statement.input_layout)
        )
          continue;
        this.allocation?.reserve(128, "input-role-layout");
        card.layouts.push({ view, part });
      }
  }
  finish() {
    this.allocation?.reserve(
      128 + this.query.index.inputs.size * 128,
      "input-role-unknown-inputs",
    );
    for (const input of this.query.index.inputs.values())
      if (!this.cards.has(input.access_ref))
        this.add(input.access_ref, null, false, {
          kind: "unknown",
          views: [],
          source_refs: [input.access_ref],
        });
    const result: GameplayInputRoleClue[] = [];
    for (const masks of this.cards.values())
      for (const card of masks.values()) {
        this.layouts(card);
        this.allocation?.reserve(192, "input-role-result");
        result.push({
          input: card.input,
          read: card.read,
          mask: card.mask,
          mask_known: card.mask_known,
          roles: card.roles,
          layouts: card.layouts,
          source_refs: gameplayReferences(
            this.allocation,
            "input-role-proof",
            [card.read.source_ref],
            gameplayReferenceValues(card.roles, (role) => role.source_refs),
            gameplayReferenceValues(
              card.layouts,
              (layout) => layout.part.source_refs,
            ),
          ),
        });
      }
    return result;
  }
}

/** A view-only index of original roles, never a new input-effect or gameplay truth. */
export function projectGameplayInputRoleClues(
  query: GameplayInputRoleContext,
): readonly GameplayInputRoleClue[] {
  const owner = new InputRoles(query),
    data = projectGameplayInputDataClues(query);
  for (const claim of gameplayInputRoleViewClaims(query))
    owner.add(claim.input_ref, claim.mask, claim.mask_known, claim.role);
  for (const detail of data)
    owner.add(detail.input_ref, detail.mask, true, {
      kind: "data",
      detail,
      views: [],
      source_refs: detail.source_refs,
    });
  owner.addresses(data);
  owner.associations();
  return owner.finish();
}
