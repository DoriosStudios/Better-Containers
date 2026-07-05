import { EquipmentSlot, GameMode, StructureSaveMode, system, world } from "@minecraft/server";
import {
  SHULKER_BLOCK_IDS,
  SHULKER_COMPONENT_ID,
  SHULKER_ENTITY_IDS,
  SHULKER_STRUCTURE_COUNTER_PROPERTY,
  getShulkerDefinition,
  getShulkerNameTag,
  getShulkerTypeFromBlockId,
  getShulkerTypeFromEntityId
} from "../containers/shulker_definitions.js";
import {
  createShulkerItem,
  getShulkerStructureKeyFromIndex,
  getShulkerStructureKeyFromItem
} from "../containers/shulker_item_inventory.js";
import {
  dropInventoryItems,
  restoreInventory,
  snapshotInventory
} from "../containers/container_inventory.js";
import { getRotation, locationsClose } from "../containers/container_locations.js";
import {
  forgetContainerOpenState,
  handleContainerClosed,
  handleContainerOpened
} from "../containers/container_open_state.js";
import { playContainerSound } from "../containers/container_sounds.js";

const pendingPlacementStructures = new Map();
const killedShulkerRestores = new Map();
const recentlyMovedShulkerItems = new Map();
const openedShulkerEntitiesByPlayer = new Map();
const suppressedShulkerRestoreKeys = new Set();
const SHULKER_ENTITY_Y_OFFSET = 0.25;
const SHULKER_STRUCTURE_STORAGE_TAG_PREFIX = "shulker_structure_";
const VANILLA_SHULKER_BOX_PATTERN = /^minecraft:(?:[a-z_]+_)?shulker_box$/;
const RECENTLY_MOVED_SHULKER_TTL = 40;
const OPENED_SHULKER_MAX_DISTANCE = 8;
const SHULKER_OPEN_SOUND = "mob.shulker.open";
const SHULKER_CLOSE_SOUND = "mob.shulker.close";
const SHULKER_FACE_DIRECTIONS = {
  down: "up",
  east: "west",
  north: "south",
  south: "north",
  up: "down",
  west: "east"
};

function getShulkerTag(type, location) {
  return `shulker_${type}_at_${location.x}_${location.y}_${location.z}`;
}

function parseShulkerTag(type, tag) {
  const prefix = `shulker_${type}_at_`;
  if (!tag.startsWith(prefix)) return undefined;

  const [x, y, z] = tag.slice(prefix.length).split("_").map(Number);
  if (![x, y, z].every(Number.isFinite)) return undefined;

  return { x, y, z };
}

function getCenteredShulkerEntityLocation(location) {
  return {
    x: location.x + 0.5,
    y: location.y + SHULKER_ENTITY_Y_OFFSET,
    z: location.z + 0.5
  };
}

function getPlacementKey(dimension, location) {
  return `${dimension.id}:${location.x}:${location.y}:${location.z}`;
}

function setShulkerRotation(entity, rotation) {
  entity.setProperty?.("better_containers:rotation", rotation);
}

function removeShulkerTags(entity) {
  try {
    for (const tag of entity.getTags()) {
      if (tag.startsWith("shulker_")) entity.removeTag(tag);
    }
  } catch {}
}

function setShulkerLocationTag(entity, type, location) {
  removeShulkerTags(entity);
  try {
    entity.addTag(getShulkerTag(type, location));
  } catch {}
}

function setShulkerNameTag(entity, type) {
  const expected = getShulkerNameTag(type);
  if (!expected) return;

  try {
    if (entity.nameTag !== expected) entity.nameTag = expected;
  } catch {}
}

function moveEntityToLocation(entity, location) {
  try {
    if (locationsClose(entity.location, location)) return;
    entity.teleport(location);
  } catch {}
}

function centerShulkerEntity(entity, type) {
  try {
    const location = entity.getTags().map((tag) => parseShulkerTag(type, tag)).find(Boolean);
    if (!location) return;
    moveEntityToLocation(entity, getCenteredShulkerEntityLocation(location));
  } catch {}
}

function getEntityBlockLocation(entity) {
  const { x, y, z } = entity.location;
  return {
    x: Math.floor(x),
    y: Math.floor(y),
    z: Math.floor(z)
  };
}

function repairShulkerEntityTagFromBlock(entity, type) {
  const definition = getShulkerDefinition(type);
  if (!definition) return false;

  try {
    const location = getEntityBlockLocation(entity);
    const block = entity.dimension.getBlock(location);
    if (block?.typeId !== definition.blockId) return false;

    setShulkerRotation(entity, getRotation(block));
    setShulkerLocationTag(entity, type, location);
    moveEntityToLocation(entity, getCenteredShulkerEntityLocation(location));
    return true;
  } catch {
    return false;
  }
}

function normalizeShulkerEntity(entity) {
  const type = getShulkerTypeFromEntityId(entity?.typeId);
  if (!type) return;

  try {
    setShulkerNameTag(entity, type);
    repairShulkerEntityTagFromBlock(entity, type);
    centerShulkerEntity(entity, type);
  } catch {}
}

function locationsWithinDistance(first, second, maxDistance) {
  const dx = first.x - second.x;
  const dy = first.y - second.y;
  const dz = first.z - second.z;
  return dx * dx + dy * dy + dz * dz <= maxDistance * maxDistance;
}

function findShulkerEntityAtBlock(dimension, type, location) {
  const definition = getShulkerDefinition(type);
  if (!definition) return undefined;

  const directEntity = dimension.getEntities({
    type: definition.entityId,
    tags: [getShulkerTag(type, location)]
  })[0];
  if (directEntity) return directEntity;

  for (const entity of dimension.getEntities({ type: definition.entityId })) {
    try {
      const parsedLocation = entity.getTags().map((tag) => parseShulkerTag(type, tag)).find(Boolean);
      if (
        parsedLocation?.x === location.x &&
        parsedLocation?.y === location.y &&
        parsedLocation?.z === location.z
      ) {
        entity.addTag(getShulkerTag(type, location));
        return entity;
      }
    } catch {}
  }

  return undefined;
}

function getRuntimeDimensionId(dimension) {
  try {
    return dimension.id.replace("minecraft:", "");
  } catch {
    return "overworld";
  }
}

function getDimensionMinY(dimension) {
  try {
    const min = dimension.heightRange?.min;
    return Number.isFinite(min) ? min : -64;
  } catch {
    return -64;
  }
}

function getShulkerStorageBlockLocation(dimension, sourceLocation) {
  return {
    x: sourceLocation.x,
    y: getDimensionMinY(dimension),
    z: sourceLocation.z
  };
}

function getStoredShulkerStructureCounter() {
  try {
    const value = world.getDynamicProperty(SHULKER_STRUCTURE_COUNTER_PROPERTY);
    return Math.max(0, Math.floor(Number(value) || 0));
  } catch {
    return 0;
  }
}

function setStoredShulkerStructureCounter(value) {
  try {
    world.setDynamicProperty(SHULKER_STRUCTURE_COUNTER_PROPERTY, Math.max(0, Math.floor(Number(value) || 0)));
  } catch {}
}

function createUniqueShulkerStructureKey() {
  let index = getStoredShulkerStructureCounter();

  for (let attempt = 0; attempt < 10000; attempt++) {
    const key = getShulkerStructureKeyFromIndex(index);
    let exists = false;

    try {
      exists = Boolean(world.structureManager.get(key));
    } catch {}

    if (!exists) {
      setStoredShulkerStructureCounter(index + 1);
      return key;
    }

    index++;
  }

  const fallbackIndex = Date.now();
  setStoredShulkerStructureCounter(fallbackIndex + 1);
  return getShulkerStructureKeyFromIndex(fallbackIndex);
}

function getShulkerStructureStorageTag(structureKey) {
  return `${SHULKER_STRUCTURE_STORAGE_TAG_PREFIX}${structureKey.replace(/[^A-Za-z0-9_]/g, "_")}`;
}

function deleteShulkerStructure(structureKey) {
  if (!structureKey) return false;

  try {
    return world.structureManager.delete(structureKey);
  } catch {
    return false;
  }
}

function saveShulkerEntityAsStructure(entity, type, rotation, sourceLocation) {
  const structureKey = createUniqueShulkerStructureKey();
  const storageBlockLocation = getShulkerStorageBlockLocation(entity.dimension, sourceLocation);

  try {
    removeShulkerTags(entity);
    entity.addTag(getShulkerStructureStorageTag(structureKey));
    setShulkerRotation(entity, rotation);
    setShulkerNameTag(entity, type);
    moveEntityToLocation(entity, getCenteredShulkerEntityLocation(storageBlockLocation));

    world.structureManager.createFromWorld(structureKey, entity.dimension, storageBlockLocation, storageBlockLocation, {
      includeBlocks: false,
      includeEntities: true,
      saveMode: StructureSaveMode.World
    });

    return structureKey;
  } catch {
    deleteShulkerStructure(structureKey);
    return undefined;
  }
}

function findPlacedShulkerEntity(dimension, type, location, ignoredIds = new Set()) {
  const definition = getShulkerDefinition(type);
  if (!definition) return undefined;

  try {
    const center = getCenteredShulkerEntityLocation(location);
    return dimension
      .getEntities({
        type: definition.entityId,
        location: center,
        maxDistance: 2
      })
      .find((entity) => !ignoredIds.has(entity.id));
  } catch {
    return undefined;
  }
}

function placeShulkerEntityStructure(dimension, type, location, rotation, structureKey) {
  const beforeIds = new Set();

  try {
    for (const entity of dimension.getEntities({
      type: getShulkerDefinition(type)?.entityId,
      location: getCenteredShulkerEntityLocation(location),
      maxDistance: 2
    })) {
      beforeIds.add(entity.id);
    }
  } catch {}

  try {
    world.structureManager.place(structureKey, dimension, location, {
      includeBlocks: false,
      includeEntities: true
    });
  } catch {
    return undefined;
  }

  const entity = findPlacedShulkerEntity(dimension, type, location, beforeIds);
  if (!entity) return undefined;

  setShulkerRotation(entity, rotation);
  setShulkerNameTag(entity, type);
  setShulkerLocationTag(entity, type, location);
  moveEntityToLocation(entity, getCenteredShulkerEntityLocation(location));
  deleteShulkerStructure(structureKey);
  return entity;
}

function getMainhandItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
  } catch {
    return undefined;
  }
}

function rememberPlacementStructure(block, dimension, player, permutationToPlace) {
  const typeId = permutationToPlace?.type?.id ?? permutationToPlace?.typeId;
  if (!SHULKER_BLOCK_IDS.has(typeId)) return;

  const mainhandItem = getMainhandItem(player);
  const structureKey = getShulkerStructureKeyFromItem(mainhandItem);
  if (!structureKey) return;

  const key = getPlacementKey(dimension, block.location);
  pendingPlacementStructures.set(key, {
    type: getShulkerTypeFromBlockId(typeId),
    structureKey
  });

  system.runTimeout(() => {
    pendingPlacementStructures.delete(key);
  }, 20);
}

function getShulkerFaceDirection(face) {
  const direction = String(face ?? "").toLowerCase();
  return SHULKER_FACE_DIRECTIONS[direction];
}

function orientShulkerPlacementToFace(event) {
  const direction = getShulkerFaceDirection(event.face);
  if (!direction) return;

  try {
    event.permutationToPlace = event.permutationToPlace.withState("minecraft:facing_direction", direction);
  } catch {}
}

function takePlacementStructureKey(block, dimension, type) {
  const key = getPlacementKey(dimension, block.location);
  const record = pendingPlacementStructures.get(key);
  if (!record || record.type !== type) return undefined;

  pendingPlacementStructures.delete(key);
  return record.structureKey;
}

function getSuppressedShulkerRestoreKeys(entity) {
  const keys = [];
  try {
    if (entity?.id) keys.push(entity.id);
  } catch {}

  try {
    for (const tag of entity.getTags()) {
      if (tag.startsWith("shulker_")) keys.push(tag);
    }
  } catch {}

  return keys;
}

function suppressShulkerRestoreForEntity(entity) {
  const keys = getSuppressedShulkerRestoreKeys(entity);
  for (const key of keys) suppressedShulkerRestoreKeys.add(key);

  system.run(() => {
    for (const key of keys) suppressedShulkerRestoreKeys.delete(key);
  });
}

function removeShulkerEntity(entity) {
  try {
    forgetContainerOpenState(entity);
    suppressShulkerRestoreForEntity(entity);
    entity.remove();
  } catch {}
}

function createShulkerEntity(block, dimension, type, rotation, structureKey) {
  const definition = getShulkerDefinition(type);
  if (!definition) return;

  const location = block.location;
  const existing = findShulkerEntityAtBlock(dimension, type, location);
  if (structureKey) {
    if (existing) removeShulkerEntity(existing);
    const placedEntity = placeShulkerEntityStructure(dimension, type, location, rotation, structureKey);
    if (placedEntity) return;
  }

  if (existing) {
    setShulkerRotation(existing, rotation);
    setShulkerNameTag(existing, type);
    centerShulkerEntity(existing, type);
    return;
  }

  const entity = dimension.spawnEntity(definition.entityId, getCenteredShulkerEntityLocation(location));
  if (!entity) return;

  setShulkerRotation(entity, rotation);
  setShulkerNameTag(entity, type);
  setShulkerLocationTag(entity, type, location);
}

function handleShulkerPlace(block, dimension) {
  if (!SHULKER_BLOCK_IDS.has(block.typeId)) return;

  const type = getShulkerTypeFromBlockId(block.typeId);
  if (!type) return;

  createShulkerEntity(block, dimension, type, getRotation(block), takePlacementStructureKey(block, dimension, type));
}

function removeEmptyVanillaDrop(dimension, location, blockItemId) {
  try {
    const oldItemEntity = dimension
      .getEntities({
        type: "item",
        maxDistance: 3,
        location
      })
      .find((entity) => {
        const itemStack = entity.getComponent("minecraft:item")?.itemStack;
        return itemStack?.typeId === blockItemId && !getShulkerStructureKeyFromItem(itemStack);
      });

    if (!oldItemEntity) return false;
    oldItemEntity.remove();
    return true;
  } catch {
    return false;
  }
}

function isCreativePlayer(player) {
  try {
    return player?.getGameMode?.() === GameMode.Creative;
  } catch {
    return false;
  }
}

function hasStoredItems(items) {
  return items.some(Boolean);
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

function rejectNestedShulkerItems(entity, players) {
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

function rememberOpenedShulkerEntity(player, entity) {
  if (!player?.id || !entity || !SHULKER_ENTITY_IDS.has(entity.typeId)) return;
  openedShulkerEntitiesByPlayer.set(player.id, entity);
}

function forgetOpenedShulkerEntity(player, entity) {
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

function handleShulkerBreak(block, dimension, brokenBlockPermutation, options = {}) {
  const { dropItem = true, player } = options;
  const brokenTypeId = brokenBlockPermutation?.type?.id ?? brokenBlockPermutation?.typeId ?? block.typeId;
  if (!SHULKER_BLOCK_IDS.has(brokenTypeId)) return;

  const type = getShulkerTypeFromBlockId(brokenTypeId);
  if (!type) return;

  const entity = findShulkerEntityAtBlock(dimension, type, block.location);
  if (entity) rejectNestedShulkerItems(entity, player ? [player] : undefined);

  const items = entity ? snapshotInventory(entity) : [];
  const rotation = entity?.getProperty?.("better_containers:rotation") ?? getRotation(block);
  const hasItems = hasStoredItems(items);
  const shouldDropItem = dropItem && (!isCreativePlayer(player) || hasItems);
  const structureKey = shouldDropItem && hasItems && entity
    ? saveShulkerEntityAsStructure(entity, type, rotation, block.location)
    : undefined;

  if (entity) {
    removeShulkerEntity(entity);
  }

  if (!shouldDropItem) return;

  const item = createShulkerItem(type, {
    structureKey,
    items
  });
  if (!item) {
    deleteShulkerStructure(structureKey);
    if (!structureKey) dropInventoryItems(dimension, items, getCenteredShulkerEntityLocation(block.location));
    return;
  }

  const dropLocation = getCenteredShulkerEntityLocation(block.location);
  system.run(() => {
    removeEmptyVanillaDrop(dimension, dropLocation, brokenTypeId);

    if (!structureKey) {
      dropInventoryItems(dimension, items, dropLocation);
    }

    try {
      dimension.spawnItem(item, dropLocation);
    } catch {}
  });
}

function getKilledShulkerRecord(entity) {
  const type = getShulkerTypeFromEntityId(entity?.typeId);
  if (!type) return undefined;

  let tags;
  try {
    tags = entity.getTags();
  } catch {
    return undefined;
  }

  const restoreKeys = getSuppressedShulkerRestoreKeys(entity);
  if (restoreKeys.some((key) => suppressedShulkerRestoreKeys.has(key))) return undefined;

  const location = tags.map((tag) => parseShulkerTag(type, tag)).find(Boolean);
  if (!location) return undefined;

  rejectNestedShulkerItems(entity);
  const inventory = snapshotInventory(entity);

  return {
    key: getShulkerTag(type, location),
    type,
    dimensionId: getRuntimeDimensionId(entity.dimension),
    rotation: entity.getProperty?.("better_containers:rotation") ?? "south",
    inventory,
    structureKey: undefined,
    location
  };
}

function recreateKilledShulker(record) {
  const definition = getShulkerDefinition(record.type);
  if (!definition) return true;

  let dimension;
  try {
    dimension = world.getDimension(record.dimensionId);
  } catch {
    return false;
  }

  const block = dimension.getBlock(record.location);
  if (block?.typeId !== definition.blockId) {
    const item = createShulkerItem(record.type, {
      structureKey: record.structureKey,
      items: record.inventory
    });
    if (item) {
      try {
        dimension.spawnItem(item, getCenteredShulkerEntityLocation(record.location));
      } catch {}
    }
    if (!record.structureKey) {
      dropInventoryItems(dimension, record.inventory, getCenteredShulkerEntityLocation(record.location));
    }
    return true;
  }

  const existing = findShulkerEntityAtBlock(dimension, record.type, record.location);
  if (existing) {
    restoreInventory(existing, record.inventory, { clearFirst: true });
    return true;
  }

  const entity = dimension.spawnEntity(definition.entityId, getCenteredShulkerEntityLocation(record.location));
  if (!entity) return false;

  setShulkerRotation(entity, record.rotation);
  setShulkerNameTag(entity, record.type);
  setShulkerLocationTag(entity, record.type, record.location);
  restoreInventory(entity, record.inventory);
  return true;
}

function queueKilledShulkerRestore(record, attempts = 0) {
  killedShulkerRestores.set(record.key, record);

  system.runTimeout(() => {
    const pendingRecord = killedShulkerRestores.get(record.key);
    if (!pendingRecord) return;
    if (recreateKilledShulker(pendingRecord)) {
      killedShulkerRestores.delete(record.key);
      return;
    }
    if (attempts < 5) queueKilledShulkerRestore(pendingRecord, attempts + 1);
    else killedShulkerRestores.delete(record.key);
  }, attempts === 0 ? 1 : 20);
}

function registerShulkerEntityRestoreEvents() {
  if (world.afterEvents.entityDie) {
    world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
      const record = getKilledShulkerRecord(deadEntity);
      if (!record) return;
      queueKilledShulkerRestore(record);
    });
  }

  if (world.beforeEvents.entityRemove) {
    world.beforeEvents.entityRemove.subscribe(({ removedEntity }) => {
      const record = getKilledShulkerRecord(removedEntity);
      if (!record) return;
      queueKilledShulkerRestore(record);
    });
  }
}

system.beforeEvents.startup.subscribe((event) => {
  event.blockComponentRegistry.registerCustomComponent(SHULKER_COMPONENT_ID, {
    beforeOnPlayerPlace(placeEvent) {
      orientShulkerPlacementToFace(placeEvent);
      rememberPlacementStructure(placeEvent.block, placeEvent.dimension, placeEvent.player, placeEvent.permutationToPlace);
    },
    onPlace({ block, dimension }) {
      handleShulkerPlace(block, dimension);
    },
    onPlayerBreak({ block, dimension, brokenBlockPermutation, player }) {
      handleShulkerBreak(block, dimension, brokenBlockPermutation, {
        dropItem: true,
        player
      });
    }
  });
});

world.afterEvents.entityContainerOpened.subscribe((event) => {
  const { entity } = event;
  if (!entity || !SHULKER_ENTITY_IDS.has(entity.typeId)) return;

  const { player } = handleContainerOpened(event, entity, (openedEntity) => {
    openedEntity.triggerEvent("better_containers:open");
    playContainerSound(openedEntity, SHULKER_OPEN_SOUND);
  });
  if (player) rememberOpenedShulkerEntity(player, entity);
  normalizeShulkerEntity(entity);
  rejectNestedShulkerItems(entity, player ? [player] : undefined);
});

world.afterEvents.entityContainerClosed?.subscribe((event) => {
  const { entity } = event;
  if (!entity || !SHULKER_ENTITY_IDS.has(entity.typeId)) return;

  const { player } = handleContainerClosed(event, entity, (closedEntity) => {
    closedEntity.triggerEvent("better_containers:close");
    playContainerSound(closedEntity, SHULKER_CLOSE_SOUND);
  });
  forgetOpenedShulkerEntity(player, entity);
});

world.afterEvents.playerInventoryItemChange.subscribe(({ beforeItemStack, itemStack, player, slot }) => {
  if (!isShulkerItem(beforeItemStack) || itemStack?.typeId === beforeItemStack.typeId) return;
  rememberMovedShulkerItem(player, beforeItemStack, slot);
  queueNestedShulkerRejectForOpenedEntity(player);
});

world.afterEvents.entityLoad.subscribe(({ entity }) => {
  normalizeShulkerEntity(entity);
});

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  normalizeShulkerEntity(entity);
});

world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleShulkerBreak(block, dimension, explodedBlockPermutation);
});

registerShulkerEntityRestoreEvents();
