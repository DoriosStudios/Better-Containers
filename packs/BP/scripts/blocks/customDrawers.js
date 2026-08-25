import { GameMode, ItemStack, system, world } from "@minecraft/server";
import {
  DRAWER_STORAGE_DEFINITIONS,
  ItemStorageManager
} from "../containers/itemStorageManager.js";
import {
  claimDrawerItemRecord,
  consumeDrawerItemRecord,
  createDrawerItemRecord,
  createDrawerRecordItem,
  getDrawerItemRecordId,
  recreateDrawerRecordItem,
  releaseDrawerItemClaim,
  restoreDrawerItemRecord
} from "../containers/drawerItemData.js";

const DRAWER_COMPONENT_ID = "better_containers:drawer";
const DRAWER_ENTITY_ID = "better_containers:drawer_entity";
const DRAWER_BLOCK_IDS = new Set(Object.keys(DRAWER_STORAGE_DEFINITIONS));
const DOUBLE_INTERACTION_TICKS = 8;
const HOPPER_BLOCK_ID = "minecraft:hopper";
const HOPPER_ACTIVE_STATE = "better_containers:hopper_active";
const HOPPER_CONNECTIONS_PROPERTY = "better_containers:hopper_connections";
const DRAWER_PLACEMENT_TIMEOUT_TICKS = 20;
const DRAWER_BREAK_SAVE_ATTEMPTS = 5;

const HOPPER_CONNECTIONS = Object.freeze([
  Object.freeze({ bit: 1, mode: "input", offset: Object.freeze({ x: 0, y: 1, z: 0 }), facing: 0 }),
  Object.freeze({ bit: 2, mode: "input", offset: Object.freeze({ x: 0, y: 0, z: 1 }), facing: 2 }),
  Object.freeze({ bit: 4, mode: "input", offset: Object.freeze({ x: 0, y: 0, z: -1 }), facing: 3 }),
  Object.freeze({ bit: 8, mode: "input", offset: Object.freeze({ x: 1, y: 0, z: 0 }), facing: 4 }),
  Object.freeze({ bit: 16, mode: "input", offset: Object.freeze({ x: -1, y: 0, z: 0 }), facing: 5 }),
  Object.freeze({ bit: 32, mode: "output", offset: Object.freeze({ x: 0, y: -1, z: 0 }) })
]);

const ALL_HOPPER_CONNECTIONS = HOPPER_CONNECTIONS.reduce(
  (mask, connection) => mask | connection.bit,
  0
);

const lastDrawerInteractions = new Map();
const pendingDrawerPlacements = new Map();

const DRAWER_MESSAGE_KEYS = Object.freeze({
  EMPTY: "better_containers.drawer.message.empty",
  STATUS: "better_containers.drawer.message.status",
  ALREADY_STORES: "better_containers.drawer.message.already_stores",
  CANNOT_STORE: "better_containers.drawer.message.cannot_store",
  HAS_LORE: "better_containers.drawer.message.has_lore",
  INVALID_ITEM: "better_containers.drawer.message.invalid_item"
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
    entity.remove();
  } catch {
    try {
      entity.triggerEvent("better_containers:instant_despawn");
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

/**
 * Reads the compact hopper connection mask stored by a Drawer entity.
 *
 * @param {import("@minecraft/server").Entity} entity Drawer entity.
 * @returns {number} Valid connection bits.
 */
function getHopperConnections(entity) {
  try {
    const value = entity.getDynamicProperty(HOPPER_CONNECTIONS_PROPERTY);
    if (typeof value !== "number" || !Number.isFinite(value)) return 0;
    return Math.max(0, Math.floor(value)) & ALL_HOPPER_CONNECTIONS;
  } catch {
    return 0;
  }
}

/**
 * Persists a compact hopper connection mask on a Drawer entity.
 *
 * An empty mask removes the dynamic property instead of retaining a zero.
 *
 * @param {import("@minecraft/server").Entity} entity Drawer entity.
 * @param {number} connections Connection bitmask.
 * @returns {boolean} Whether the property was updated.
 */
function setHopperConnections(entity, connections) {
  const normalized = Math.max(0, Math.floor(Number(connections) || 0)) & ALL_HOPPER_CONNECTIONS;
  try {
    entity.setDynamicProperty(HOPPER_CONNECTIONS_PROPERTY, normalized || undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * Enables or disables the conditional Drawer block tick.
 *
 * @param {import("@minecraft/server").Block} block Drawer block.
 * @param {boolean} active Whether hopper automation is active.
 * @returns {boolean} Whether the state is now correct.
 */
function setDrawerHopperActive(block, active) {
  try {
    if (block.permutation.getState(HOPPER_ACTIVE_STATE) === active) return true;
    block.setPermutation(block.permutation.withState(HOPPER_ACTIVE_STATE, active));
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns a neighboring block using a fixed relative offset.
 *
 * @param {import("@minecraft/server").Block} block Origin block.
 * @param {{x: number, y: number, z: number}} offset Relative block position.
 * @returns {import("@minecraft/server").Block | undefined}
 */
function getOffsetBlock(block, offset) {
  try {
    return block.offset(offset);
  } catch {
    return undefined;
  }
}

/**
 * Tests whether a hopper occupies one registered Drawer connection.
 *
 * Input hoppers must point into the Drawer. A hopper below the Drawer is an
 * output because vanilla hoppers always pull from the block above them.
 *
 * @param {import("@minecraft/server").Block | undefined} hopper Candidate hopper.
 * @param {{mode: string, facing?: number}} connection Connection definition.
 * @returns {boolean}
 */
function isConnectedHopper(hopper, connection) {
  if (!hopper || hopper.typeId !== HOPPER_BLOCK_ID) return false;
  if (connection.mode === "output") return true;

  try {
    return hopper.permutation.getState("facing_direction") === connection.facing;
  } catch {
    return false;
  }
}

/**
 * Returns whether redstone currently disables a hopper.
 *
 * @param {import("@minecraft/server").Block} hopper Hopper block.
 * @returns {boolean}
 */
function isHopperPowered(hopper) {
  try {
    return hopper.permutation.getState("toggle_bit") === true;
  } catch {
    return false;
  }
}

/**
 * Gets a hopper's five-slot inventory container.
 *
 * @param {import("@minecraft/server").Block} hopper Hopper block.
 * @returns {import("@minecraft/server").Container | undefined}
 */
function getHopperContainer(hopper) {
  try {
    return hopper.getComponent("minecraft:inventory")?.container
      ?? hopper.getComponent("inventory")?.container;
  } catch {
    return undefined;
  }
}

/**
 * Discovers every valid hopper immediately adjacent to a Drawer.
 *
 * This scan only runs when the Drawer is placed or when an active Drawer must
 * recover a missing connection cache. Normal ticks use the stored bitmask.
 *
 * @param {import("@minecraft/server").Block} block Drawer block.
 * @returns {number} Discovered connection bitmask.
 */
function discoverDrawerHopperConnections(block) {
  let connections = 0;
  for (const connection of HOPPER_CONNECTIONS) {
    const hopper = getOffsetBlock(block, connection.offset);
    if (isConnectedHopper(hopper, connection)) connections |= connection.bit;
  }
  return connections;
}

/**
 * Rebuilds one Drawer's hopper cache and conditional tick state.
 *
 * @param {import("@minecraft/server").Block} block Drawer block.
 * @param {import("@minecraft/server").Entity} entity Drawer entity.
 * @returns {number} Discovered connection bitmask.
 */
function refreshDrawerHopperConnections(block, entity) {
  const connections = discoverDrawerHopperConnections(block);
  setHopperConnections(entity, connections);
  setDrawerHopperActive(block, connections !== 0);
  return connections;
}

/**
 * Registers one placed hopper with every Drawer it can service.
 *
 * A hopper may pull from a Drawer above while simultaneously pointing into a
 * different Drawer, so every possible relative connection is evaluated.
 *
 * @param {import("@minecraft/server").Block} hopper Placed hopper block.
 * @returns {void}
 */
function registerPlacedHopper(hopper) {
  if (hopper.typeId !== HOPPER_BLOCK_ID) return;

  for (const connection of HOPPER_CONNECTIONS) {
    const drawer = getOffsetBlock(hopper, {
      x: -connection.offset.x,
      y: -connection.offset.y,
      z: -connection.offset.z
    });
    if (!drawer || !DRAWER_BLOCK_IDS.has(drawer.typeId)) continue;
    if (!isConnectedHopper(hopper, connection)) continue;

    const entity = ensureDrawerEntity(drawer);
    if (!entity) continue;

    const connections = getHopperConnections(entity) | connection.bit;
    setHopperConnections(entity, connections);
    setDrawerHopperActive(drawer, true);
  }
}

/**
 * Removes one item from a hopper after the Drawer accepted it.
 *
 * @param {import("@minecraft/server").Container} container Hopper inventory.
 * @param {number} slot Source slot.
 * @param {ItemStack} item Source item snapshot.
 * @returns {boolean} Whether the hopper inventory was committed.
 */
function consumeHopperItem(container, slot, item) {
  try {
    if (item.amount <= 1) {
      container.setItem(slot, undefined);
    } else {
      item.amount -= 1;
      container.setItem(slot, item);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Moves one eligible item from an input hopper into a Drawer.
 *
 * The Drawer transaction commits first. If changing the hopper inventory
 * fails unexpectedly, the exact inserted amount is rolled back immediately.
 *
 * @param {import("@minecraft/server").Container} container Hopper inventory.
 * @param {() => ItemStorageManager | undefined} getManager Lazy manager accessor.
 * @returns {boolean} Whether one item was transferred.
 */
function transferHopperInput(container, getManager) {
  for (let slot = 0; slot < container.size; slot++) {
    const item = container.getItem(slot);
    if (!item || ItemStorageManager.hasLore(item)) continue;

    const manager = getManager();
    if (!manager) return false;

    const inserted = manager.insert(item.typeId, 1, { exact: true });
    if (inserted !== 1) continue;
    if (consumeHopperItem(container, slot, item)) return true;

    const index = manager.findExistingType(item.typeId);
    if (index !== undefined) manager.extract(index, 1, { exact: true });
    return false;
  }
  return false;
}

/**
 * Tests whether a hopper can accept one generated item without mutating it.
 *
 * @param {import("@minecraft/server").Container} container Hopper inventory.
 * @param {ItemStack} item Item that would be inserted.
 * @returns {boolean}
 */
function canHopperAccept(container, item) {
  try {
    for (let slot = 0; slot < container.size; slot++) {
      const existing = container.getItem(slot);
      if (!existing) return true;
      if (existing.amount < existing.maxAmount && existing.isStackableWith(item)) return true;
    }
  } catch {}
  return false;
}

/**
 * Moves one item from a Drawer into the hopper directly below it.
 *
 * Extraction is restored if the destination rejects the item unexpectedly.
 *
 * @param {import("@minecraft/server").Container} container Hopper inventory.
 * @param {() => ItemStorageManager | undefined} getManager Lazy manager accessor.
 * @returns {boolean} Whether one item was transferred.
 */
function transferHopperOutput(container, getManager) {
  const manager = getManager();
  if (!manager) return false;

  const typeId = manager.getType(0);
  if (!typeId || manager.getAmount(0) <= 0) return false;

  let item;
  try {
    item = new ItemStack(typeId, 1);
  } catch {
    return false;
  }
  if (!canHopperAccept(container, item)) return false;

  const extracted = manager.extract(0, 1, { exact: true });
  if (!extracted) return false;

  try {
    const overflow = container.addItem(item);
    if (!overflow) return true;
  } catch {}

  manager.insert(extracted.typeId, extracted.amount, {
    exact: true,
    indices: [extracted.index]
  });
  return false;
}

/**
 * Processes one conditional Drawer hopper tick.
 *
 * Only cached positions are checked. Invalid connections are removed, and the
 * block stops ticking as soon as its last hopper connection disappears.
 *
 * @param {import("@minecraft/server").Block} block Ticking Drawer block.
 * @returns {void}
 */
function handleDrawerHopperTick(block) {
  const entity = findDrawerEntity(block) ?? ensureDrawerEntity(block);
  if (!entity) {
    setDrawerHopperActive(block, false);
    return;
  }

  let connections = getHopperConnections(entity);
  if (connections === 0) connections = refreshDrawerHopperConnections(block, entity);
  if (connections === 0) return;

  let validConnections = 0;
  let manager;
  const getManager = () => {
    if (manager) return manager;
    try {
      manager = new ItemStorageManager(block, entity, { syncDisplay: false });
    } catch {
      return undefined;
    }
    return manager;
  };

  for (const connection of HOPPER_CONNECTIONS) {
    if ((connections & connection.bit) === 0) continue;

    const hopper = getOffsetBlock(block, connection.offset);
    if (!isConnectedHopper(hopper, connection)) continue;
    validConnections |= connection.bit;
    if (isHopperPowered(hopper)) continue;

    const container = getHopperContainer(hopper);
    if (!container) continue;

    if (connection.mode === "input") {
      transferHopperInput(container, getManager);
    } else {
      transferHopperOutput(container, getManager);
    }
  }

  if (validConnections !== connections) setHopperConnections(entity, validConnections);
  setDrawerHopperActive(block, validConnections !== 0);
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
function handleDrawerBreak({ block, dimension = block?.dimension, brokenBlockPermutation, player }) {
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

function rememberDrawerPlacement(event) {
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

function handleDrawerPlace(block) {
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

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  blockComponentRegistry.registerCustomComponent(DRAWER_COMPONENT_ID, {
    beforeOnPlayerPlace(event) {
      rememberDrawerPlacement(event);
    },
    onPlace({ block }) {
      handleDrawerPlace(block);
    },
    onTick({ block }) {
      handleDrawerHopperTick(block);
    },
    onPlayerBreak({ block, dimension, brokenBlockPermutation, player }) {
      handleDrawerBreak({ block, dimension, brokenBlockPermutation, player });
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
  if (block.typeId === HOPPER_BLOCK_ID) {
    registerPlacedHopper(block);
    return;
  }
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

world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleDrawerBreak({
    block,
    dimension,
    brokenBlockPermutation: explodedBlockPermutation
  });
});
