import { system } from "@minecraft/server";
import { DRAWER_BLOCK_IDS, ensureDrawerEntity, getDrawerEntities, removeDrawerEntity } from "./entities.js";
import { ItemStorageManager } from "./itemStorageManager.js";
import { refreshDrawerHopperConnections } from "./hoppers.js";
import {
  getPlayerInventoryContainer, getSelectedItem, isCreative, showDrawerMessage, DRAWER_MESSAGE_KEYS
} from "./interactions.js";
import {
  claimDrawerItemRecord,
  consumeDrawerItemRecord,
  createDrawerItemRecord,
  createDrawerRecordItem,
  getDrawerItemRecordId,
  recreateDrawerRecordItem,
  releaseDrawerItemClaim,
  restoreDrawerItemRecord
} from "./drawerItemData.js";

const DRAWER_PLACEMENT_TIMEOUT_TICKS = 20;
const DRAWER_BREAK_SAVE_ATTEMPTS = 5;
const pendingDrawerPlacements = new Map();

function getBrokenDrawerTypeId(block, brokenBlockPermutation) {
  return brokenBlockPermutation?.type?.id
    ?? brokenBlockPermutation?.typeId
    ?? block?.typeId;
}

function clearDrawerStorage(manager) {
  if (!manager) return;

  for (let index = 0; index < manager.getTypeSlotCount(); index++) {
    const amount = manager.getAmount(index);
    if (amount > 0 && manager.extract(index, amount, { exact: true })) continue;

    try {
      manager.clear(index);
    } catch {}
  }
}

function spawnDrawerDrop(dimension, item, location, attempt = 0) {
  try {
    dimension.spawnItem(item, location);
    return;
  } catch {}

  if (attempt + 1 >= DRAWER_BREAK_SAVE_ATTEMPTS) return;
  system.runTimeout(() => spawnDrawerDrop(dimension, item, location, attempt + 1), 1);
}

function finishDrawerBreak(context, attempt = 0) {
  const { block, dimension, entities, manager, record, shouldDrop } = context;
  let recordItem;

  if (shouldDrop) {
    recordItem = createDrawerRecordItem(record);
    if (!recordItem) {
      if (attempt + 1 < DRAWER_BREAK_SAVE_ATTEMPTS) {
        system.runTimeout(() => finishDrawerBreak(context, attempt + 1), 1);
      }
      return;
    }
  }

  clearDrawerStorage(manager);
  for (const entity of entities) removeDrawerEntity(entity);

  if (!recordItem) return;
  spawnDrawerDrop(dimension, recordItem.item, {
    x: block.location.x + 0.5,
    y: block.location.y + 0.5,
    z: block.location.z + 0.5
  });
}

/**
 * Persists and drops one Drawer without relying on a delayed vanilla item
 * replacement. The empty loot table guarantees that this is the only drop.
 *
 * @param {object} event Player-break or explosion event data.
 * @param {import("@minecraft/server").Block} event.block Broken block location.
 * @param {import("@minecraft/server").Dimension} [event.dimension] Broken block dimension.
 * @param {import("@minecraft/server").BlockPermutation} event.brokenBlockPermutation Previous permutation.
 * @param {import("@minecraft/server").Player} [event.player] Breaking player.
 */
export function handleDrawerBreak({ block, dimension = block?.dimension, brokenBlockPermutation, player }) {
  const blockTypeId = getBrokenDrawerTypeId(block, brokenBlockPermutation);
  if (!block || !dimension || !DRAWER_BLOCK_IDS.has(blockTypeId)) return;

  const entities = getDrawerEntities(block);
  const entity = entities[0];
  let manager;

  if (entity) {
    try {
      manager = new ItemStorageManager(block, entity, {
        blockTypeId,
        syncDisplay: false
      });
    } catch {}
  }

  const record = manager
    ? createDrawerItemRecord(manager, blockTypeId)
    : { version: 1, blockTypeId, slots: [] };
  const shouldDrop = !isCreative(player) || record.slots.length > 0;

  finishDrawerBreak({
    block,
    dimension,
    entities,
    manager,
    record,
    shouldDrop
  });
}

function getDrawerPlacementKey(block, dimension = block?.dimension) {
  const { x, y, z } = block.location;
  return `${dimension.id}:${x},${y},${z}`;
}

function showInvalidDrawerItem(player) {
  if (!player) return;
  system.run(() => {
    try {
      showDrawerMessage(player, DRAWER_MESSAGE_KEYS.INVALID_ITEM);
    } catch {}
  });
}

export function rememberDrawerPlacement(event) {
  const blockTypeId = event.permutationToPlace?.type?.id ?? event.permutationToPlace?.typeId;
  if (!DRAWER_BLOCK_IDS.has(blockTypeId)) return;

  const selected = getSelectedItem(event.player);
  const claim = claimDrawerItemRecord(selected?.item, blockTypeId);
  if (claim.status === "empty") return;

  if (claim.status !== "ready") {
    event.cancel = true;
    showInvalidDrawerItem(event.player);
    return;
  }

  const key = getDrawerPlacementKey(event.block, event.dimension);
  const previous = pendingDrawerPlacements.get(key);
  if (previous?.id !== undefined) releaseDrawerItemClaim(previous.id);

  const pending = {
    id: claim.id,
    record: claim.record,
    player: event.player,
    selectedSlot: selected?.slot,
    creative: isCreative(event.player)
  };
  pendingDrawerPlacements.set(key, pending);

  system.runTimeout(() => {
    if (pendingDrawerPlacements.get(key) !== pending) return;
    pendingDrawerPlacements.delete(key);
    releaseDrawerItemClaim(pending.id);
  }, DRAWER_PLACEMENT_TIMEOUT_TICKS);
}

function takeDrawerPlacement(block) {
  const key = getDrawerPlacementKey(block);
  const pending = pendingDrawerPlacements.get(key);
  if (pending) pendingDrawerPlacements.delete(key);
  return pending;
}

function rollbackRestoredDrawer(manager, record) {
  if (!manager) return;
  for (const slot of [...record.slots].reverse()) {
    try {
      manager.extract(slot.index, slot.amount, { exact: true });
    } catch {}
  }
}

function giveOrDropDrawerItem(player, dimension, item, location) {
  if (!item) return;

  try {
    const inventory = getPlayerInventoryContainer(player);
    const overflow = inventory?.addItem(item);
    if (inventory && !overflow) return;
    if (overflow) item = overflow;
  } catch {}

  spawnDrawerDrop(dimension, item, location);
}

function removeCreativeDrawerToken(pending) {
  if (!pending.creative || !pending.player) return;

  const inventory = getPlayerInventoryContainer(pending.player);
  if (!inventory) return;

  const preferredSlot = Number.isInteger(pending.selectedSlot) ? pending.selectedSlot : -1;
  const slots = preferredSlot >= 0
    ? [preferredSlot, ...Array.from({ length: inventory.size }, (_, index) => index).filter((index) => index !== preferredSlot)]
    : Array.from({ length: inventory.size }, (_, index) => index);

  for (const slot of slots) {
    const item = inventory.getItem(slot);
    if (getDrawerItemRecordId(item) !== pending.id) continue;

    if (item.amount <= 1) {
      inventory.setItem(slot, undefined);
    } else {
      item.amount--;
      inventory.setItem(slot, item);
    }
    return;
  }
}

function rollbackDrawerPlacement(block, entity, manager, pending) {
  rollbackRestoredDrawer(manager, pending.record);
  if (entity) removeDrawerEntity(entity);

  const dimension = block.dimension;
  const location = {
    x: block.location.x + 0.5,
    y: block.location.y + 0.5,
    z: block.location.z + 0.5
  };

  try {
    block.setType("minecraft:air");
  } catch {}

  if (pending.creative) return;
  giveOrDropDrawerItem(
    pending.player,
    dimension,
    recreateDrawerRecordItem(pending.id, pending.record),
    location
  );
}

export function handleDrawerPlace(block) {
  const pending = takeDrawerPlacement(block);
  const entity = ensureDrawerEntity(block);

  if (!pending) {
    if (entity) refreshDrawerHopperConnections(block, entity);
    return;
  }

  let manager;
  let restored = false;
  try {
    manager = new ItemStorageManager(block, entity, { syncDisplay: false });
    restored = restoreDrawerItemRecord(manager, pending.record);
  } catch {}

  const consumed = restored && consumeDrawerItemRecord(pending.id);
  if (!consumed) {
    rollbackDrawerPlacement(block, entity, manager, pending);
    releaseDrawerItemClaim(pending.id);
    return;
  }

  removeCreativeDrawerToken(pending);
  releaseDrawerItemClaim(pending.id);
  refreshDrawerHopperConnections(block, entity);
}
