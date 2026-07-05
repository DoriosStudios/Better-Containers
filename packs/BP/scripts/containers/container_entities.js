import { system, world } from "@minecraft/server";
import {
  CHEST_TYPES,
  DIMENSION_IDS,
  DOUBLE_ENTITY_IDS,
  getChestDefinition,
  getChestTypeFromEntityId,
  getDoubleChestNameTag,
  getSingleChestNameTag
} from "./chest_definitions.js";
import {
  getCenteredDoubleEntityLocation,
  getCenteredSingleEntityLocation,
  getDoubleBlockPositions,
  getDoubleChestOrientationEvent,
  getDoubleChestPartTag,
  getDoubleChestTag,
  getSingleChestTag,
  getRotation,
  locationsClose,
  locationsEqual,
  parseDoubleChestTag,
  parseSingleChestTag,
  setSelectionForBlocks
} from "./container_locations.js";
import {
  clearInventory,
  dropInventoryItems,
  restoreInventory,
  snapshotInventory,
  splitDoubleChestInventory,
  transferInventoryAtOffset
} from "./container_inventory.js";

const killedChestRestores = new Map();
const suppressedChestRestoreKeys = new Set();

export function setChestProperties(entity, type) {
  entity.setProperty?.("better_containers:chest_type", type);
}

export function setChestNameTag(entity, type, isDouble) {
  const expected = isDouble ? getDoubleChestNameTag(type) : getSingleChestNameTag(type);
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

export function ejectChestFromVehicle(entity) {
  try {
    const vehicle = entity.getComponent("minecraft:riding")?.entityRidingOn;
    vehicle?.getComponent("minecraft:rideable")?.ejectRider(entity);
    return Boolean(vehicle);
  } catch {
    return false;
  }
}

export function centerSingleChestEntity(entity, type) {
  try {
    ejectChestFromVehicle(entity);
    const location = entity.getTags().map((tag) => parseSingleChestTag(type, tag)).find(Boolean);
    if (!location) return;
    moveEntityToLocation(entity, getCenteredSingleEntityLocation(location));
  } catch {}
}

export function getDoubleChestLocationsFromEntity(entity, type) {
  try {
    const taggedLocations = entity.getTags().map((tag) => parseDoubleChestTag(type, tag)).find(Boolean);
    if (taggedLocations) return taggedLocations;
  } catch {}

  const [locationA, locationB] = getDoubleBlockPositions(entity);
  return { locationA, locationB };
}

export function addDoubleChestPartTags(entity, type, locationA, locationB) {
  try {
    entity.addTag(getDoubleChestPartTag(type, locationA));
    entity.addTag(getDoubleChestPartTag(type, locationB));
  } catch {}
}

function ensureDoubleChestTags(entity, type, locationA, locationB) {
  try {
    entity.addTag(getDoubleChestTag(type, locationA, locationB));
  } catch {}
  addDoubleChestPartTags(entity, type, locationA, locationB);
}

export function centerDoubleChestEntity(entity, type) {
  try {
    ejectChestFromVehicle(entity);
    const { locationA, locationB } = getDoubleChestLocationsFromEntity(entity, type);
    moveEntityToLocation(entity, getCenteredDoubleEntityLocation(locationA, locationB));
  } catch {}
}

export function spawnDoubleChestEntity(dimension, entityId, locationA, locationB, rotation) {
  const spawnLocation = getCenteredDoubleEntityLocation(locationA, locationB);
  const spawnEvent = getDoubleChestOrientationEvent(rotation);

  try {
    return dimension.spawnEntity(entityId, spawnLocation, { spawnEvent });
  } catch {
    return undefined;
  }
}

export function restoreDoubleChestHitbox(entity, rotation = entity.getProperty?.("better_containers:rotation") ?? "north") {
  try {
    setSelectionForBlocks(entity.dimension, getDoubleBlockPositions(entity), true);
  } catch {}
}

function removeChestTags(entity) {
  try {
    for (const tag of entity.getTags()) {
      if (tag.startsWith("chest_")) entity.removeTag(tag);
    }
  } catch {}
}

function setSingleChestLocationTag(entity, type, location) {
  removeChestTags(entity);
  try {
    entity.addTag(getSingleChestTag(type, location));
  } catch {}
}

function setDoubleChestLocationTags(entity, type, locationA, locationB) {
  removeChestTags(entity);
  ensureDoubleChestTags(entity, type, locationA, locationB);
}

function getEntityBlockLocation(entity) {
  const { x, y, z } = entity.location;
  return {
    x: Math.floor(x),
    y: Math.floor(y),
    z: Math.floor(z)
  };
}

function repairSingleChestEntityTagFromBlock(entity, type) {
  const definition = getChestDefinition(type);
  if (!definition) return false;

  try {
    const location = getEntityBlockLocation(entity);
    const block = entity.dimension.getBlock(location);
    if (block?.typeId !== definition.blockId) return false;

    entity.setProperty?.("better_containers:rotation", getRotation(block));
    setChestProperties(entity, type);
    setChestNameTag(entity, type, false);
    setSingleChestLocationTag(entity, type, location);
    centerSingleChestEntity(entity, type);
    setSelectionForBlocks(entity.dimension, [location], false);
    return true;
  } catch {
    return false;
  }
}

function repairDoubleChestEntityTagFromBlocks(entity, type) {
  const definition = getChestDefinition(type);
  if (!definition) return false;

  try {
    const [locationA, locationB] = getDoubleBlockPositions(entity);
    const blockA = entity.dimension.getBlock(locationA);
    const blockB = entity.dimension.getBlock(locationB);
    if (blockA?.typeId !== definition.blockId || blockB?.typeId !== definition.blockId) return false;

    const rotation = getRotation(blockA);
    if (getRotation(blockB) !== rotation) return false;

    entity.setProperty?.("better_containers:rotation", rotation);
    setChestProperties(entity, type);
    setChestNameTag(entity, type, true);
    setDoubleChestLocationTags(entity, type, locationA, locationB);
    centerDoubleChestEntity(entity, type);
    restoreDoubleChestHitbox(entity, rotation);
    return true;
  } catch {
    return false;
  }
}

export function normalizeChestEntity(entity) {
  const type = getChestTypeFromEntityId(entity?.typeId);
  if (!type) return;

  try {
    if (DOUBLE_ENTITY_IDS.has(entity.typeId)) {
      repairDoubleChestEntityTagFromBlocks(entity, type);
      return;
    }

    repairSingleChestEntityTagFromBlock(entity, type);
  } catch {}
}

function runNextTick(callback) {
  system.runTimeout(callback, 1);
}

function finalizeSingleChestEntity(entity, type, location, rotation) {
  entity.setProperty?.("better_containers:rotation", rotation);
  setChestProperties(entity, type);
  setChestNameTag(entity, type, false);
  setSingleChestLocationTag(entity, type, location);
  entity.triggerEvent("better_containers:open_close");
  centerSingleChestEntity(entity, type);
  runNextTick(() => {
    centerSingleChestEntity(entity, type);
  });
}

function finalizeDoubleChestEntity(entity, type, locationA, locationB, rotation) {
  entity.setProperty?.("better_containers:rotation", rotation);
  setChestProperties(entity, type);
  setChestNameTag(entity, type, true);
  setDoubleChestLocationTags(entity, type, locationA, locationB);
  entity.triggerEvent("better_containers:open_close");
  centerDoubleChestEntity(entity, type);
  runNextTick(() => {
    centerDoubleChestEntity(entity, type);
  });
}

function getSuppressedChestRestoreKeys(entity) {
  const keys = [];
  try {
    if (entity?.id) keys.push(entity.id);
  } catch {}

  try {
    for (const tag of entity.getTags()) {
      if (tag.startsWith("chest_")) keys.push(tag);
    }
  } catch {}

  return keys;
}

function suppressChestRestoreForEntity(entity) {
  const keys = getSuppressedChestRestoreKeys(entity);
  for (const key of keys) suppressedChestRestoreKeys.add(key);

  system.run(() => {
    for (const key of keys) suppressedChestRestoreKeys.delete(key);
  });
}

export function removeEntity(entity) {
  try {
    suppressChestRestoreForEntity(entity);
    entity.remove();
  } catch {}
}

function getRuntimeDimensionId(dimension) {
  try {
    return dimension.id.replace("minecraft:", "");
  } catch {
    return "overworld";
  }
}

function getKilledChestRecord(entity) {
  const type = getChestTypeFromEntityId(entity?.typeId);
  if (!type) return undefined;

  let tags;
  try {
    tags = entity.getTags();
  } catch {
    return undefined;
  }

  const restoreKeys = getSuppressedChestRestoreKeys(entity);
  if (restoreKeys.some((key) => suppressedChestRestoreKeys.has(key))) return undefined;

  const isDouble = DOUBLE_ENTITY_IDS.has(entity.typeId);
  const rotation = entity.getProperty?.("better_containers:rotation") ?? "north";
  const inventory = snapshotInventory(entity);
  const dimensionId = getRuntimeDimensionId(entity.dimension);

  if (isDouble) {
    const locations = tags.map((tag) => parseDoubleChestTag(type, tag)).find(Boolean);
    if (!locations) return undefined;

    return {
      key: getDoubleChestTag(type, locations.locationA, locations.locationB),
      type,
      isDouble: true,
      dimensionId,
      rotation,
      inventory,
      ...locations
    };
  }

  const location = tags.map((tag) => parseSingleChestTag(type, tag)).find(Boolean);
  if (!location) return undefined;

  return {
    key: getSingleChestTag(type, location),
    type,
    isDouble: false,
    dimensionId,
    rotation,
    inventory,
    location
  };
}

function recreateKilledChest(record) {
  const definition = getChestDefinition(record.type);
  if (!definition) return true;

  let dimension;
  try {
    dimension = world.getDimension(record.dimensionId);
  } catch {
    return false;
  }

  if (record.isDouble) {
    const firstBlock = dimension.getBlock(record.locationA);
    const secondBlock = dimension.getBlock(record.locationB);
    const firstBlockExists = firstBlock?.typeId === definition.blockId;
    const secondBlockExists = secondBlock?.typeId === definition.blockId;

    if (!firstBlockExists || !secondBlockExists) {
      const remainingLocation = firstBlockExists ? record.locationA : secondBlockExists ? record.locationB : undefined;

      if (!remainingLocation) {
        dropInventoryItems(dimension, record.inventory, getCenteredDoubleEntityLocation(record.locationA, record.locationB));
        return true;
      }

      const { remainingItems, brokenItems, brokenLocation } = splitDoubleChestInventory(
        record.inventory,
        record.locationA,
        record.locationB,
        remainingLocation
      );
      dropInventoryItems(dimension, brokenItems, getCenteredSingleEntityLocation(brokenLocation));

      const remainingKey = getSingleChestTag(record.type, remainingLocation);
      const existingSingle = dimension.getEntities({ tags: [remainingKey] })[0];
      if (existingSingle) {
        restoreInventory(existingSingle, remainingItems, { clearFirst: true });
        setSelectionForBlocks(dimension, [remainingLocation], false);
        return true;
      }

      const entity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(remainingLocation));
      if (!entity) return false;

      finalizeSingleChestEntity(entity, record.type, remainingLocation, record.rotation);
      restoreInventory(entity, remainingItems);
      setSelectionForBlocks(dimension, [remainingLocation], false);
      return true;
    }

    const existing = findDoubleChestEntityAtBlock(dimension, record.type, record.locationA);
    if (existing?.entity) {
      restoreInventory(existing.entity, record.inventory, { clearFirst: true });
      return true;
    }

    const entity = spawnDoubleChestEntity(
      dimension,
      definition.doubleEntityId,
      record.locationA,
      record.locationB,
      record.rotation
    );

    if (!entity) return false;

    finalizeDoubleChestEntity(entity, record.type, record.locationA, record.locationB, record.rotation);
    restoreInventory(entity, record.inventory);
    setSelectionForBlocks(dimension, [record.locationA, record.locationB], true);
    return true;
  }

  const block = dimension.getBlock(record.location);
  if (block?.typeId !== definition.blockId) {
    dropInventoryItems(dimension, record.inventory, getCenteredSingleEntityLocation(record.location));
    return true;
  }
  if (findDoubleChestEntityAtBlock(dimension, record.type, record.location)) return true;
  const existing = dimension.getEntities({ tags: [record.key] })[0];
  if (existing) {
    restoreInventory(existing, record.inventory, { clearFirst: true });
    return true;
  }

  const entity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(record.location));
  if (!entity) return false;

  finalizeSingleChestEntity(entity, record.type, record.location, record.rotation);
  restoreInventory(entity, record.inventory);
  setSelectionForBlocks(dimension, [record.location], false);
  return true;
}

function queueKilledChestRestore(record, attempts = 0) {
  killedChestRestores.set(record.key, record);

  system.runTimeout(() => {
    const pendingRecord = killedChestRestores.get(record.key);
    if (!pendingRecord) return;
    if (recreateKilledChest(pendingRecord)) {
      killedChestRestores.delete(record.key);
      return;
    }
    if (attempts < 5) queueKilledChestRestore(pendingRecord, attempts + 1);
    else killedChestRestores.delete(record.key);
  }, attempts === 0 ? 1 : 20);
}

export function registerChestEntityRestoreEvents() {
  if (world.afterEvents.entityDie) {
    world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
      const record = getKilledChestRecord(deadEntity);
      if (!record) return;
      queueKilledChestRestore(record);
    });
  }

  if (world.beforeEvents.entityRemove) {
    world.beforeEvents.entityRemove.subscribe(({ removedEntity }) => {
      const record = getKilledChestRecord(removedEntity);
      if (!record) return;
      queueKilledChestRestore(record);
    });
  }
}

export function ensureChestNameTags() {
  for (const dimensionId of DIMENSION_IDS) {
    let dimension;
    try {
      dimension = world.getDimension(dimensionId);
    } catch {
      continue;
    }

    for (const type of CHEST_TYPES) {
      const definition = getChestDefinition(type);
      for (const entity of dimension.getEntities({ type: definition.singleEntityId })) {
        try {
          setChestNameTag(entity, type, false);
          if (ejectChestFromVehicle(entity)) centerSingleChestEntity(entity, type);
        } catch {}
      }

      for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
        try {
          setChestNameTag(entity, type, true);
          const { locationA, locationB } = getDoubleChestLocationsFromEntity(entity, type);
          addDoubleChestPartTags(entity, type, locationA, locationB);
          if (ejectChestFromVehicle(entity)) {
            centerDoubleChestEntity(entity, type);
            restoreDoubleChestHitbox(entity);
          }
        } catch {}
      }
    }
  }
}

export function ensureChestEntitiesStayUnmounted() {
  for (const dimensionId of DIMENSION_IDS) {
    let dimension;
    try {
      dimension = world.getDimension(dimensionId);
    } catch {
      continue;
    }

    for (const type of CHEST_TYPES) {
      const definition = getChestDefinition(type);
      for (const entity of dimension.getEntities({ type: definition.singleEntityId })) {
        try {
          if (ejectChestFromVehicle(entity)) centerSingleChestEntity(entity, type);
        } catch {}
      }

      for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
        try {
          if (!ejectChestFromVehicle(entity)) continue;
          centerDoubleChestEntity(entity, type);
          restoreDoubleChestHitbox(entity);
        } catch {}
      }
    }
  }
}

export function ensureChestHitboxes() {
  for (const dimensionId of DIMENSION_IDS) {
    let dimension;
    try {
      dimension = world.getDimension(dimensionId);
    } catch {
      continue;
    }

    for (const type of CHEST_TYPES) {
      const definition = getChestDefinition(type);
      for (const entity of dimension.getEntities({ type: definition.singleEntityId })) {
        try {
          centerSingleChestEntity(entity, type);
        } catch {}
      }

      for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
        try {
          centerDoubleChestEntity(entity, type);
          restoreDoubleChestHitbox(entity);
        } catch {}
      }
    }
  }
}

export function findDoubleChestEntityAtBlock(dimension, type, location) {
  const definition = getChestDefinition(type);
  if (!definition) return undefined;

  const partTag = getDoubleChestPartTag(type, location);
  const directEntity = dimension.getEntities({ type: definition.doubleEntityId, tags: [partTag] })[0];
  if (directEntity) {
    const { locationA, locationB } = getDoubleChestLocationsFromEntity(directEntity, type);
    const firstMatches = locationsEqual(locationA, location);
    const secondMatches = locationsEqual(locationB, location);
    if (firstMatches || secondMatches) {
      return {
        entity: directEntity,
        locationA,
        locationB,
        otherLocation: firstMatches ? locationB : locationA
      };
    }
  }

  for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
    for (const tag of entity.getTags()) {
      const locations = parseDoubleChestTag(type, tag);
      if (!locations) continue;

      const { locationA, locationB } = locations;
      const firstMatches = locationsEqual(locationA, location);
      const secondMatches = locationsEqual(locationB, location);

      if (firstMatches || secondMatches) {
        addDoubleChestPartTags(entity, type, locationA, locationB);
        return {
          entity,
          locationA,
          locationB,
          otherLocation: firstMatches ? locationB : locationA
        };
      }
    }
  }

  return undefined;
}

export function createSingleChestEntity(block, dimension, type, rotation) {
  const definition = getChestDefinition(type);
  if (!definition) return;

  const location = block.location;
  const existing = dimension.getEntities({ tags: [getSingleChestTag(type, location)] })[0];
  if (existing) {
    finalizeSingleChestEntity(existing, type, location, rotation);
    setSelectionForBlocks(dimension, [location], false);
    return;
  }

  const entity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(location));
  if (!entity) return;

  finalizeSingleChestEntity(entity, type, location, rotation);
  setSelectionForBlocks(dimension, [location], false);
}

export function createDoubleChestEntity(block, dimension, type, rotation, neighborLocation) {
  const definition = getChestDefinition(type);
  if (!definition) return;

  const location = block.location;
  const existing = findDoubleChestEntityAtBlock(dimension, type, location)?.entity
    ?? findDoubleChestEntityAtBlock(dimension, type, neighborLocation)?.entity;
  if (existing) {
    finalizeDoubleChestEntity(existing, type, location, neighborLocation, rotation);
    setSelectionForBlocks(dimension, [location, neighborLocation], true);
    return;
  }

  const doubleEntity = spawnDoubleChestEntity(dimension, definition.doubleEntityId, location, neighborLocation, rotation);
  if (!doubleEntity) return;

  finalizeDoubleChestEntity(doubleEntity, type, location, neighborLocation, rotation);
  setSelectionForBlocks(dimension, [location, neighborLocation], true);

  const doubleInventory = doubleEntity.getComponent("inventory")?.container;
  const halfSize = Math.floor((doubleInventory?.size ?? 0) / 2);

  for (const chestLocation of [location, neighborLocation]) {
    const singleTag = getSingleChestTag(type, chestLocation);
    const oldEntity = dimension.getEntities({ tags: [singleTag] })[0];
    if (!oldEntity) continue;

    const startSlot = locationsEqual(chestLocation, location) ? 0 : halfSize;
    transferInventoryAtOffset(oldEntity, doubleEntity, startSlot);
    clearInventory(oldEntity);
    removeEntity(oldEntity);
  }
}
