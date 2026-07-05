import { system, world } from "@minecraft/server";
import {
  BARREL_BLOCK_IDS,
  BARREL_COMPONENT_ID,
  BARREL_ENTITY_IDS,
  getBarrelDefinition,
  getBarrelNameTag,
  getBarrelTypeFromBlockId,
  getBarrelTypeFromEntityId
} from "../containers/barrel_definitions.js";
import {
  dropInventory,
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

const BARREL_ENTITY_Y_OFFSET = 0.24375;
const BARREL_OPEN_SOUND = "block.barrel.open";
const BARREL_CLOSE_SOUND = "block.barrel.close";
const killedBarrelRestores = new Map();
const suppressedBarrelRestoreKeys = new Set();

function getBarrelTag(type, location) {
  return `barrel_${type}_at_${location.x}_${location.y}_${location.z}`;
}

function parseBarrelTag(type, tag) {
  const prefix = `barrel_${type}_at_`;
  if (!tag.startsWith(prefix)) return undefined;

  const [x, y, z] = tag.slice(prefix.length).split("_").map(Number);
  if (![x, y, z].every(Number.isFinite)) return undefined;

  return { x, y, z };
}

function getCenteredBarrelEntityLocation(location) {
  return {
    x: location.x + 0.5,
    y: location.y + BARREL_ENTITY_Y_OFFSET,
    z: location.z + 0.5
  };
}

function setBarrelRotation(entity, rotation) {
  entity.setProperty?.("better_containers:rotation", rotation);
}

function setBarrelNameTag(entity, type) {
  const expected = getBarrelNameTag(type);
  if (!expected) return;

  try {
    if (entity.nameTag !== expected) entity.nameTag = expected;
  } catch {}
}

function removeBarrelTags(entity) {
  try {
    for (const tag of entity.getTags()) {
      if (tag.startsWith("barrel_")) entity.removeTag(tag);
    }
  } catch {}
}

function setBarrelLocationTag(entity, type, location) {
  removeBarrelTags(entity);
  try {
    entity.addTag(getBarrelTag(type, location));
  } catch {}
}

function moveEntityToLocation(entity, location) {
  try {
    if (locationsClose(entity.location, location)) return;
    entity.teleport(location);
  } catch {}
}

function centerBarrelEntity(entity, type) {
  try {
    const location = entity.getTags().map((tag) => parseBarrelTag(type, tag)).find(Boolean);
    if (!location) return;
    moveEntityToLocation(entity, getCenteredBarrelEntityLocation(location));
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

function repairBarrelEntityTagFromBlock(entity, type) {
  const definition = getBarrelDefinition(type);
  if (!definition) return false;

  try {
    const location = getEntityBlockLocation(entity);
    const block = entity.dimension.getBlock(location);
    if (block?.typeId !== definition.blockId) return false;

    setBarrelRotation(entity, getRotation(block));
    setBarrelLocationTag(entity, type, location);
    moveEntityToLocation(entity, getCenteredBarrelEntityLocation(location));
    return true;
  } catch {
    return false;
  }
}

function findBarrelEntityAtBlock(dimension, type, location) {
  const definition = getBarrelDefinition(type);
  if (!definition) return undefined;

  const directEntity = dimension.getEntities({
    type: definition.entityId,
    tags: [getBarrelTag(type, location)]
  })[0];
  if (directEntity) return directEntity;

  for (const entity of dimension.getEntities({ type: definition.entityId })) {
    try {
      const parsedLocation = entity.getTags().map((tag) => parseBarrelTag(type, tag)).find(Boolean);
      if (
        parsedLocation?.x === location.x &&
        parsedLocation?.y === location.y &&
        parsedLocation?.z === location.z
      ) {
        entity.addTag(getBarrelTag(type, location));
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

function getSuppressedBarrelRestoreKeys(entity) {
  const keys = [];
  try {
    if (entity?.id) keys.push(entity.id);
  } catch {}

  try {
    for (const tag of entity.getTags()) {
      if (tag.startsWith("barrel_")) keys.push(tag);
    }
  } catch {}

  return keys;
}

function suppressBarrelRestoreForEntity(entity) {
  const keys = getSuppressedBarrelRestoreKeys(entity);
  for (const key of keys) suppressedBarrelRestoreKeys.add(key);

  system.run(() => {
    for (const key of keys) suppressedBarrelRestoreKeys.delete(key);
  });
}

function removeBarrelEntity(entity) {
  try {
    forgetContainerOpenState(entity);
    suppressBarrelRestoreForEntity(entity);
    entity.remove();
  } catch {}
}

function createBarrelEntity(block, dimension, type, rotation) {
  const definition = getBarrelDefinition(type);
  if (!definition) return;

  const location = block.location;
  const existing = findBarrelEntityAtBlock(dimension, type, location);
  if (existing) {
    setBarrelRotation(existing, rotation);
    setBarrelNameTag(existing, type);
    centerBarrelEntity(existing, type);
    return;
  }

  const entity = dimension.spawnEntity(definition.entityId, getCenteredBarrelEntityLocation(location));
  if (!entity) return;

  setBarrelRotation(entity, rotation);
  setBarrelNameTag(entity, type);
  setBarrelLocationTag(entity, type, location);
}

function ensureBarrelEntityForBlock(block, dimension) {
  if (!block || !BARREL_BLOCK_IDS.has(block.typeId)) return;

  const type = getBarrelTypeFromBlockId(block.typeId);
  if (!type) return;

  if (findBarrelEntityAtBlock(dimension, type, block.location)) return;
  createBarrelEntity(block, dimension, type, getRotation(block));
}

function normalizeBarrelEntity(entity) {
  const type = getBarrelTypeFromEntityId(entity?.typeId);
  if (!type) return;

  try {
    setBarrelNameTag(entity, type);
    repairBarrelEntityTagFromBlock(entity, type);
    centerBarrelEntity(entity, type);
  } catch {}
}

function handleBarrelPlace(block, dimension) {
  if (!BARREL_BLOCK_IDS.has(block.typeId)) return;

  const type = getBarrelTypeFromBlockId(block.typeId);
  if (!type) return;

  createBarrelEntity(block, dimension, type, getRotation(block));
}

function handleBarrelBreak(block, dimension, brokenBlockPermutation) {
  const brokenTypeId = brokenBlockPermutation?.type?.id ?? brokenBlockPermutation?.typeId ?? block.typeId;
  if (!BARREL_BLOCK_IDS.has(brokenTypeId)) return;

  const type = getBarrelTypeFromBlockId(brokenTypeId);
  if (!type) return;

  const entity = findBarrelEntityAtBlock(dimension, type, block.location);
  if (!entity) return;

  dropInventory(entity);
  removeBarrelEntity(entity);
}

function getKilledBarrelRecord(entity) {
  const type = getBarrelTypeFromEntityId(entity?.typeId);
  if (!type) return undefined;

  let tags;
  try {
    tags = entity.getTags();
  } catch {
    return undefined;
  }

  const restoreKeys = getSuppressedBarrelRestoreKeys(entity);
  if (restoreKeys.some((key) => suppressedBarrelRestoreKeys.has(key))) return undefined;

  const location = tags.map((tag) => parseBarrelTag(type, tag)).find(Boolean);
  if (!location) return undefined;

  return {
    key: getBarrelTag(type, location),
    type,
    dimensionId: getRuntimeDimensionId(entity.dimension),
    rotation: entity.getProperty?.("better_containers:rotation") ?? "south",
    inventory: snapshotInventory(entity),
    location
  };
}

function recreateKilledBarrel(record) {
  const definition = getBarrelDefinition(record.type);
  if (!definition) return true;

  let dimension;
  try {
    dimension = world.getDimension(record.dimensionId);
  } catch {
    return false;
  }

  const block = dimension.getBlock(record.location);
  if (block?.typeId !== definition.blockId) {
    dropInventoryItems(dimension, record.inventory, getCenteredBarrelEntityLocation(record.location));
    return true;
  }

  const existing = findBarrelEntityAtBlock(dimension, record.type, record.location);
  if (existing) {
    restoreInventory(existing, record.inventory, { clearFirst: true });
    return true;
  }

  const entity = dimension.spawnEntity(definition.entityId, getCenteredBarrelEntityLocation(record.location));
  if (!entity) return false;

  setBarrelRotation(entity, record.rotation);
  setBarrelNameTag(entity, record.type);
  setBarrelLocationTag(entity, record.type, record.location);
  restoreInventory(entity, record.inventory);
  return true;
}

function queueKilledBarrelRestore(record, attempts = 0) {
  killedBarrelRestores.set(record.key, record);

  system.runTimeout(() => {
    const pendingRecord = killedBarrelRestores.get(record.key);
    if (!pendingRecord) return;
    if (recreateKilledBarrel(pendingRecord)) {
      killedBarrelRestores.delete(record.key);
      return;
    }
    if (attempts < 5) queueKilledBarrelRestore(pendingRecord, attempts + 1);
    else killedBarrelRestores.delete(record.key);
  }, attempts === 0 ? 1 : 20);
}

function registerBarrelEntityRestoreEvents() {
  if (world.afterEvents.entityDie) {
    world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
      const record = getKilledBarrelRecord(deadEntity);
      if (!record) return;
      queueKilledBarrelRestore(record);
    });
  }

  if (world.beforeEvents.entityRemove) {
    world.beforeEvents.entityRemove.subscribe(({ removedEntity }) => {
      const record = getKilledBarrelRecord(removedEntity);
      if (!record) return;
      queueKilledBarrelRestore(record);
    });
  }
}

system.beforeEvents.startup.subscribe((event) => {
  event.blockComponentRegistry.registerCustomComponent(BARREL_COMPONENT_ID, {
    onPlace({ block, dimension }) {
      handleBarrelPlace(block, dimension);
    },
    onPlayerBreak({ block, dimension, brokenBlockPermutation }) {
      handleBarrelBreak(block, dimension, brokenBlockPermutation);
    }
  });
});

world.afterEvents.entityContainerOpened.subscribe((event) => {
  const { entity } = event;
  if (!entity || !BARREL_ENTITY_IDS.has(entity.typeId)) return;

  const type = getBarrelTypeFromEntityId(entity.typeId);
  if (type) normalizeBarrelEntity(entity);

  handleContainerOpened(event, entity, (openedEntity) => {
    openedEntity.triggerEvent("better_containers:open");
    playContainerSound(openedEntity, BARREL_OPEN_SOUND);
  });
});

world.afterEvents.entityContainerClosed?.subscribe((event) => {
  const { entity } = event;
  if (!entity || !BARREL_ENTITY_IDS.has(entity.typeId)) return;

  handleContainerClosed(event, entity, (closedEntity) => {
    closedEntity.triggerEvent("better_containers:close");
    playContainerSound(closedEntity, BARREL_CLOSE_SOUND);
  });
});

world.afterEvents.playerInteractWithBlock.subscribe(({ block, player }) => {
  ensureBarrelEntityForBlock(block, player.dimension);
});

world.afterEvents.playerPlaceBlock.subscribe(({ block, dimension }) => {
  ensureBarrelEntityForBlock(block, dimension);
});

world.afterEvents.entityLoad.subscribe(({ entity }) => {
  normalizeBarrelEntity(entity);
});

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  normalizeBarrelEntity(entity);
});

world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleBarrelBreak(block, dimension, explodedBlockPermutation);
});

registerBarrelEntityRestoreEvents();
