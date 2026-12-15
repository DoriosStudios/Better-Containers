import { ItemStack } from "@minecraft/server";
import { ItemStorageManager } from "./itemStorageManager.js";
import { DRAWER_BLOCK_IDS, ensureDrawerEntity, findDrawerEntity } from "./entities.js";

export const HOPPER_BLOCK_ID = "minecraft:hopper";
const HOPPER_ACTIVE_STATE = "better_containers:hopper_active";
const HOPPER_CONNECTIONS_PROPERTY = "better_containers:hopper_connections";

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
    // Bedrock's generated state list only includes vanilla block states.
    const permutation = /** @type {import("@minecraft/server").BlockPermutation & {
     *   getState(name: "better_containers:hopper_active"): boolean,
     *   withState(name: "better_containers:hopper_active", value: boolean): import("@minecraft/server").BlockPermutation
     * }} */ (block.permutation);
    if (permutation.getState(HOPPER_ACTIVE_STATE) === active) return true;
    block.setPermutation(permutation.withState(HOPPER_ACTIVE_STATE, active));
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
export function refreshDrawerHopperConnections(block, entity) {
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
export function registerPlacedHopper(hopper) {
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
export function handleDrawerHopperTick(block) {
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
