import { system } from "@minecraft/server";
import { SHULKER_BLOCK_IDS, SHULKER_ENTITY_IDS } from "../config.js";

const recentlyMovedShulkerItems = new Map();
const openedShulkerEntitiesByPlayer = new Map();
const VANILLA_SHULKER_BOX_PATTERN = /^minecraft:(?:[a-z_]+_)?shulker_box$/;
const RECENTLY_MOVED_SHULKER_TTL = 40;
const OPENED_SHULKER_MAX_DISTANCE = 8;

function locationsWithinDistance(first, second, maxDistance) {
  const dx = first.x - second.x;
  const dy = first.y - second.y;
  const dz = first.z - second.z;
  return dx * dx + dy * dy + dz * dz <= maxDistance * maxDistance;
}

function isShulkerItem(item) {
  const typeId = item?.typeId;
  return SHULKER_BLOCK_IDS.has(typeId) || VANILLA_SHULKER_BOX_PATTERN.test(typeId ?? "");
}

function getPlayerInventoryContainer(player) {
  try {
    return player.getComponent("inventory")?.container;
  } catch {
    return undefined;
  }
}

function pruneRecentlyMovedShulkerItems() {
  const now = system.currentTick;
  for (const [playerId, records] of recentlyMovedShulkerItems) {
    const activeRecords = records.filter((record) => now - record.tick <= RECENTLY_MOVED_SHULKER_TTL);
    if (activeRecords.length > 0) recentlyMovedShulkerItems.set(playerId, activeRecords);
    else recentlyMovedShulkerItems.delete(playerId);
  }
}

function rememberMovedShulkerItem(player, item, slot) {
  if (!player?.id || !isShulkerItem(item)) return;

  pruneRecentlyMovedShulkerItems();

  const records = recentlyMovedShulkerItems.get(player.id) ?? [];
  records.push({
    item: item?.clone?.() ?? item,
    slot,
    tick: system.currentTick
  });
  recentlyMovedShulkerItems.set(player.id, records.slice(-8));
}

function takeRecentMovedShulkerRecord(player, item) {
  if (!player?.id || !isShulkerItem(item)) return undefined;

  pruneRecentlyMovedShulkerItems();

  const records = recentlyMovedShulkerItems.get(player.id);
  if (!records) return undefined;

  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index];
    if (record.item?.typeId !== item.typeId) continue;

    records.splice(index, 1);
    if (records.length > 0) recentlyMovedShulkerItems.set(player.id, records);
    else recentlyMovedShulkerItems.delete(player.id);
    return record;
  }

  return undefined;
}

function findNearbyPlayers(entity, maxDistance = 8) {
  try {
    return entity.dimension.getPlayers({
      location: entity.location,
      maxDistance
    });
  } catch {
    return [];
  }
}

function returnItemToPlayer(player, item, preferredSlot, options = {}) {
  const container = getPlayerInventoryContainer(player);
  if (!container) return false;

  const { exactSlot = false } = options;
  const itemToReturn = item?.clone?.() ?? item;

  if (exactSlot && (!Number.isInteger(preferredSlot) || preferredSlot < 0 || preferredSlot >= container.size)) {
    return false;
  }

  if (Number.isInteger(preferredSlot) && preferredSlot >= 0 && preferredSlot < container.size) {
    try {
      if (!container.getItem(preferredSlot)) {
        container.setItem(preferredSlot, itemToReturn);
        return true;
      }
    } catch {}

    if (exactSlot) return false;
  }

  try {
    return !container.addItem(itemToReturn);
  } catch {
    return false;
  }
}

function returnNestedShulkerItem(entity, item, players = findNearbyPlayers(entity)) {
  for (const player of players) {
    const record = takeRecentMovedShulkerRecord(player, item);
    if (record) return returnItemToPlayer(player, item, record.slot, { exactSlot: true });
  }

  for (const player of players) {
    if (returnItemToPlayer(player, item)) return true;
  }

  return false;
}

export function rejectNestedShulkerItems(entity, players) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return;

    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!isShulkerItem(item)) continue;

      container.setItem(slot, undefined);

      if (!returnNestedShulkerItem(entity, item, players)) {
        try {
          container.setItem(slot, item);
        } catch {}
      }
    }
  } catch {}
}

export function rememberOpenedShulkerEntity(player, entity) {
  if (!player?.id || !entity || !SHULKER_ENTITY_IDS.has(entity.typeId)) return;
  openedShulkerEntitiesByPlayer.set(player.id, entity);
}

export function forgetOpenedShulkerEntity(player, entity) {
  if (!player?.id) return;

  const openedEntity = openedShulkerEntitiesByPlayer.get(player.id);
  if (!openedEntity) return;

  try {
    if (entity && openedEntity.id !== entity.id) return;
  } catch {}

  openedShulkerEntitiesByPlayer.delete(player.id);
}

function getOpenedShulkerEntity(player) {
  const entity = player?.id ? openedShulkerEntitiesByPlayer.get(player.id) : undefined;
  if (!entity) return undefined;

  try {
    if (
      SHULKER_ENTITY_IDS.has(entity.typeId) &&
      entity.dimension.id === player.dimension.id &&
      locationsWithinDistance(entity.location, player.location, OPENED_SHULKER_MAX_DISTANCE)
    ) {
      return entity;
    }
  } catch {
  }

  openedShulkerEntitiesByPlayer.delete(player.id);
  return undefined;
}

function queueNestedShulkerRejectForOpenedEntity(player) {
  if (!player?.id) return;

  system.runTimeout(() => {
    const entity = getOpenedShulkerEntity(player);
    if (entity) rejectNestedShulkerItems(entity, [player]);
  }, 1);
}

/** @param {import("@minecraft/server").PlayerInventoryItemChangeAfterEvent} event */
export function handleShulkerInventoryChange({ beforeItemStack, itemStack, player, slot }) {
  if (!isShulkerItem(beforeItemStack) || itemStack?.typeId === beforeItemStack.typeId) return;
  rememberMovedShulkerItem(player, beforeItemStack, slot);
  queueNestedShulkerRejectForOpenedEntity(player);
}
