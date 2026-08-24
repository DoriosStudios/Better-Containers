import { GameMode, ItemStack, system, world } from "@minecraft/server";
import {
  DRAWER_STORAGE_DEFINITIONS,
  ItemStorageManager
} from "../containers/itemStorageManager.js";

const DRAWER_COMPONENT_ID = "better_containers:drawer";
const DRAWER_ENTITY_ID = "better_containers:drawer_entity";
const DRAWER_BLOCK_IDS = new Set(Object.keys(DRAWER_STORAGE_DEFINITIONS));
const DOUBLE_INTERACTION_TICKS = 8;

const lastDrawerInteractions = new Map();

const DRAWER_MESSAGE_KEYS = Object.freeze({
  EMPTY: "better_containers.drawer.message.empty",
  STATUS: "better_containers.drawer.message.status",
  ALREADY_STORES: "better_containers.drawer.message.already_stores",
  CANNOT_STORE: "better_containers.drawer.message.cannot_store",
  HAS_LORE: "better_containers.drawer.message.has_lore"
});

const DRAWER_ROTATIONS = {
  north: 0,
  south: 180,
  west: -90,
  east: 90
};

const OPPOSITE_DRAWER_FACES = {
  north: "south",
  south: "north",
  west: "east",
  east: "west"
};

function getDrawerInteractionKey(block) {
  const { x, y, z } = block.location;
  return `${block.dimension.id}:${x},${y},${z}`;
}

function isDoubleDrawerInteraction(player, block) {
  const tick = system.currentTick;
  const drawerKey = getDrawerInteractionKey(block);
  const previous = lastDrawerInteractions.get(player.id);

  if (
    previous?.drawerKey === drawerKey
    && tick - previous.tick <= DOUBLE_INTERACTION_TICKS
  ) {
    lastDrawerInteractions.delete(player.id);
    return true;
  }

  lastDrawerInteractions.set(player.id, { drawerKey, tick });
  return false;
}

function getDrawerLocation(block) {
  return {
    x: block.location.x + 0.5,
    y: block.location.y,
    z: block.location.z + 0.5
  };
}

function getDrawerRotation(block) {
  try {
    return block.permutation.getState("minecraft:cardinal_direction") ?? "south";
  } catch {
    return "south";
  }
}

function isDrawerFrontFace(block, blockFace) {
  const face = String(blockFace).toLowerCase();
  return OPPOSITE_DRAWER_FACES[face] === getDrawerRotation(block);
}

function getDrawerEntities(block) {
  try {
    return block.dimension
      .getEntitiesAtBlockLocation(block.location)
      .filter((entity) => entity.typeId === DRAWER_ENTITY_ID);
  } catch {
    return [];
  }
}

function centerDrawerEntity(entity, block) {
  try {
    entity.teleport(getDrawerLocation(block), {
      rotation: {
        x: 0,
        y: DRAWER_ROTATIONS[getDrawerRotation(block)] ?? 0
      }
    });
  } catch {}
}

function removeDrawerEntity(entity) {
  try {
    entity.triggerEvent("better_containers:despawn");
  } catch {
    try {
      entity.remove();
    } catch {}
  }
}

export function findDrawerEntity(block) {
  return getDrawerEntities(block)[0];
}

export function ensureDrawerEntity(block) {
  if (!block || !DRAWER_BLOCK_IDS.has(block.typeId)) return undefined;

  const entities = getDrawerEntities(block);
  let entity = entities[0];

  for (let index = 1; index < entities.length; index++) {
    removeDrawerEntity(entities[index]);
  }

  if (!entity) {
    try {
      entity = block.dimension.spawnEntity(DRAWER_ENTITY_ID, getDrawerLocation(block));
    } catch {
      return undefined;
    }
  }

  centerDrawerEntity(entity, block);

  try {
    new ItemStorageManager(block, entity);
  } catch {}

  return entity;
}

export function removeDrawerEntities(block) {
  for (const entity of getDrawerEntities(block)) removeDrawerEntity(entity);
}

function getPlayerInventoryContainer(player) {
  try {
    return player.getComponent("minecraft:inventory")?.container
      ?? player.getComponent("inventory")?.container;
  } catch {
    return undefined;
  }
}

function getSelectedItem(player) {
  try {
    const inventory = getPlayerInventoryContainer(player);
    if (!inventory) return undefined;

    const slot = player.selectedSlotIndex ?? 0;
    return {
      inventory,
      slot,
      item: inventory.getItem(slot)
    };
  } catch {
    return undefined;
  }
}

function isCreative(player) {
  try {
    return player.getGameMode() === GameMode.Creative;
  } catch {
    return false;
  }
}

/**
 * Creates a translated item-name message from an item stack or type ID.
 *
 * @param {ItemStack | string | undefined} item Item stack or identifier.
 * @returns {import("@minecraft/server").RawMessage}
 */
function getLocalizedItemName(item) {
  try {
    const itemStack = typeof item === "string" ? new ItemStack(item, 1) : item;
    return { translate: itemStack.localizationKey };
  } catch {
    return { text: typeof item === "string" ? item : item?.typeId ?? "" };
  }
}

/**
 * Displays one localized Drawer action-bar message.
 *
 * @param {import("@minecraft/server").Player} player Target player.
 * @param {string} translate Translation key.
 * @param {import("@minecraft/server").RawMessage[]} [replacements] Translation arguments.
 * @returns {void}
 */
function showDrawerMessage(player, translate, replacements = []) {
  const message = { translate };
  if (replacements.length > 0) message.with = { rawtext: replacements };
  player.onScreenDisplay.setActionBar(message);
}
function showStorageAmount(player, manager, index) {
  const typeId = manager.getType(index);
  if (!typeId) {
    showDrawerMessage(player, DRAWER_MESSAGE_KEYS.EMPTY);
    return;
  }

  const amount = manager.getAmount(index);
  const capacity = manager.getCapacity(index, typeId);
  showDrawerMessage(player, DRAWER_MESSAGE_KEYS.STATUS, [
    getLocalizedItemName(typeId),
    { text: String(amount) },
    { text: String(capacity) }
  ]);
}

function restoreInsertedAmount(manager, index, amount) {
  try {
    manager.extract(index, amount, { exact: true });
  } catch {}
}

function consumeSelectedItems(player, selected, amount) {
  if (isCreative(player)) return true;

  try {
    const current = selected.inventory.getItem(selected.slot);
    if (!current || current.typeId !== selected.item.typeId || current.amount < amount) return false;

    if (current.amount === amount) {
      selected.inventory.setItem(selected.slot, undefined);
    } else {
      current.amount -= amount;
      selected.inventory.setItem(selected.slot, current);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Restores items to their original Drawer index after delivery fails.
 *
 * @param {ItemStorageManager} manager Drawer storage manager.
 * @param {import("../containers/itemStorageManager.js").ExtractedItems} extracted Extraction record.
 * @param {number} amount Amount to restore.
 * @returns {number} Amount restored successfully.
 */
function restoreExtractedItems(manager, extracted, amount) {
  try {
    return manager.insert(extracted.typeId, amount, {
      exact: true,
      indices: [extracted.index]
    });
  } catch {
    return 0;
  }
}

/**
 * Gives extracted items to a player and drops any inventory overflow.
 *
 * @param {import("@minecraft/server").Player} player Receiving player.
 * @param {ItemStorageManager} manager Drawer storage manager.
 * @param {import("../containers/itemStorageManager.js").ExtractedItems} extracted Extraction record.
 * @returns {number} Amount successfully delivered or dropped.
 */
function deliverExtractedItems(player, manager, extracted) {
  const inventory = getPlayerInventoryContainer(player);
  if (!inventory) {
    restoreExtractedItems(manager, extracted, extracted.amount);
    return 0;
  }

  let itemStack;
  try {
    itemStack = new ItemStack(extracted.typeId, extracted.amount);
  } catch {
    restoreExtractedItems(manager, extracted, extracted.amount);
    return 0;
  }

  let overflow;
  try {
    overflow = inventory.addItem(itemStack);
  } catch {
    restoreExtractedItems(manager, extracted, extracted.amount);
    return 0;
  }

  if (!overflow) return extracted.amount;

  try {
    player.dimension.spawnItem(overflow, player.location);
    return extracted.amount;
  } catch {
    const restored = restoreExtractedItems(manager, extracted, overflow.amount);
    return extracted.amount - restored;
  }
}

function handleDrawerInteraction(block, player) {
  if (!player) return;

  const entity = ensureDrawerEntity(block);
  if (!entity) return;

  let manager;
  try {
    manager = new ItemStorageManager(block, entity);
  } catch {
    return;
  }

  const selected = getSelectedItem(player);
  if (!selected?.item) {
    showStorageAmount(player, manager, 0);
    return;
  }

  if (ItemStorageManager.hasLore(selected.item)) {
    showDrawerMessage(player, DRAWER_MESSAGE_KEYS.HAS_LORE, [
      getLocalizedItemName(selected.item)
    ]);
    return;
  }

  const index = manager.findType(selected.item.typeId);
  if (index === undefined) {
    const storedType = manager.getType(0);
    showDrawerMessage(
      player,
      storedType ? DRAWER_MESSAGE_KEYS.ALREADY_STORES : DRAWER_MESSAGE_KEYS.CANNOT_STORE,
      [getLocalizedItemName(storedType ?? selected.item)]
    );
    return;
  }
  if (manager.getType(index) === undefined && !ItemStorageManager.canStoreItem(selected.item.typeId)) {
    showDrawerMessage(player, DRAWER_MESSAGE_KEYS.CANNOT_STORE, [getLocalizedItemName(selected.item)]);
    return;
  }

  const inserted = manager.insert(selected.item.typeId, selected.item.amount);
  if (inserted <= 0) {
    showStorageAmount(player, manager, index);
    return;
  }

  if (!consumeSelectedItems(player, selected, inserted)) {
    restoreInsertedAmount(manager, index, inserted);
    return;
  }

  showStorageAmount(player, manager, index);
  try {
    block.dimension.playSound("random.pop", block.center(), {
      pitch: 1.2,
      volume: 0.5
    });
  } catch {}
}

function handleDrawerInsertAll(block, player) {
  const entity = ensureDrawerEntity(block);
  if (!entity) return;

  let manager;
  try {
    manager = new ItemStorageManager(block, entity);
  } catch {
    return;
  }

  const typeId = manager.getType(0);
  if (!typeId) {
    showStorageAmount(player, manager, 0);
    return;
  }

  const inventory = getPlayerInventoryContainer(player);
  if (!inventory) return;

  let totalInserted = 0;
  for (let slot = 0; slot < inventory.size; slot++) {
    const item = inventory.getItem(slot);
    if (!item || item.typeId !== typeId || ItemStorageManager.hasLore(item)) continue;

    const inserted = manager.insert(typeId, item.amount, { indices: [0] });
    if (inserted <= 0) break;

    if (!consumeSelectedItems(player, { inventory, slot, item }, inserted)) {
      restoreInsertedAmount(manager, 0, inserted);
      continue;
    }

    totalInserted += inserted;
    if (inserted < item.amount) break;
  }

  showStorageAmount(player, manager, 0);
  if (totalInserted <= 0) return;

  try {
    block.dimension.playSound("random.pop", block.center(), {
      pitch: 1.2,
      volume: 0.5
    });
  } catch {}
}

function handleDrawerHit(block, player) {
  const entity = ensureDrawerEntity(block);
  if (!entity) return;

  let manager;
  try {
    manager = new ItemStorageManager(block, entity);
  } catch {
    return;
  }

  const typeId = manager.getType(0);
  const storedAmount = manager.getAmount(0);
  if (!typeId || storedAmount <= 0) return;

  const requested = player.isSneaking
    ? ItemStorageManager.getMaximumStackSize(typeId)
    : 1;
  const amount = Math.min(requested, storedAmount);
  const extracted = manager.extract(0, amount, { exact: true });
  if (!extracted) return;

  const delivered = deliverExtractedItems(player, manager, extracted);
  showStorageAmount(player, manager, 0);
  if (delivered <= 0) return;

  try {
    block.dimension.playSound("random.pop", block.center(), {
      pitch: 1.2,
      volume: 0.5
    });
  } catch {}
}

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  blockComponentRegistry.registerCustomComponent(DRAWER_COMPONENT_ID, {
    onPlace({ block }) {
      ensureDrawerEntity(block);
    },
    onPlayerBreak({ block }) {
      removeDrawerEntities(block);
    },
    onPlayerInteract({ block, player, face }) {
      if (!player || !isDrawerFrontFace(block, face)) return;

      if (isDoubleDrawerInteraction(player, block)) {
        handleDrawerInsertAll(block, player);
        return;
      }

      handleDrawerInteraction(block, player);
    }
  });
});

world.afterEvents.playerPlaceBlock.subscribe(({ block }) => {
  ensureDrawerEntity(block);
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  lastDrawerInteractions.delete(playerId);
});

world.afterEvents.entityHitBlock.subscribe(({ blockFace, damagingEntity, hitBlock }) => {
  if (damagingEntity.typeId !== "minecraft:player") return;
  if (!DRAWER_BLOCK_IDS.has(hitBlock.typeId)) return;
  if (!isDrawerFrontFace(hitBlock, blockFace)) return;

  handleDrawerHit(hitBlock, damagingEntity);
});

world.afterEvents.blockExplode.subscribe(({ block, explodedBlockPermutation }) => {
  const blockTypeId = explodedBlockPermutation?.type?.id
    ?? explodedBlockPermutation?.typeId
    ?? block?.typeId;
  if (DRAWER_BLOCK_IDS.has(blockTypeId)) removeDrawerEntities(block);
});
