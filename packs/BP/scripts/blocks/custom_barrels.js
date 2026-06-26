import { system, world } from "@minecraft/server";
import {
  BARREL_BLOCK_IDS,
  BARREL_COMPONENT_ID,
  BARREL_ENTITY_IDS,
  BARREL_TYPES,
  DIMENSION_IDS,
  getBarrelDefinition,
  getBarrelNameTag,
  getBarrelTypeFromBlockId,
  getBarrelTypeFromEntityId
} from "../containers/barrel_definitions.js";
import {
  clearInventory,
  dropInventory,
  dropInventoryItems,
  restoreInventory,
  snapshotInventory
} from "../containers/container_inventory.js";
import { getRotation, locationsClose } from "../containers/container_locations.js";

const REPAIR_SCAN_RADIUS = 8;
const REPAIR_SCAN_BATCH_SIZE = 128;
const BARREL_ENTITY_Y_OFFSET = 0.24375;
const queuedRepairChecks = [];
const queuedRepairKeys = new Set();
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

function setBarrelProperties(entity, type, rotation) {
  entity.setProperty?.("better_containers:barrel_type", type);
  entity.setProperty?.("better_containers:rotation", rotation);
}

function setBarrelNameTag(entity, type) {
  const expected = getBarrelNameTag(type);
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

function centerBarrelEntity(entity, type) {
  try {
    const location = entity.getTags().map((tag) => parseBarrelTag(type, tag)).find(Boolean);
    if (!location) return;
    moveEntityToLocation(entity, getCenteredBarrelEntityLocation(location));
  } catch {}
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
    setBarrelProperties(existing, type, rotation);
    setBarrelNameTag(existing, type);
    centerBarrelEntity(existing, type);
    return;
  }

  const entity = dimension.spawnEntity(definition.entityId, getCenteredBarrelEntityLocation(location));
  if (!entity) return;

  setBarrelProperties(entity, type, rotation);
  setBarrelNameTag(entity, type);
  entity.addTag(getBarrelTag(type, location));
  entity.triggerEvent("better_containers:open_close");
}

function ensureBarrelEntityForBlock(block, dimension) {
  if (!block || !BARREL_BLOCK_IDS.has(block.typeId)) return;

  const type = getBarrelTypeFromBlockId(block.typeId);
  if (!type) return;

  if (findBarrelEntityAtBlock(dimension, type, block.location)) return;
  createBarrelEntity(block, dimension, type, getRotation(block));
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

  setBarrelProperties(entity, record.type, record.rotation);
  setBarrelNameTag(entity, record.type);
  entity.addTag(record.key);
  entity.triggerEvent("better_containers:open_close");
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

function ensureBarrelNameTags() {
  for (const dimensionId of DIMENSION_IDS) {
    let dimension;
    try {
      dimension = world.getDimension(dimensionId);
    } catch {
      continue;
    }

    for (const type of BARREL_TYPES) {
      const definition = getBarrelDefinition(type);
      for (const entity of dimension.getEntities({ type: definition.entityId })) {
        try {
          setBarrelNameTag(entity, type);
          const location = entity.getTags().map((tag) => parseBarrelTag(type, tag)).find(Boolean);
          const block = location ? dimension.getBlock(location) : undefined;
          if (block?.typeId === definition.blockId) setBarrelProperties(entity, type, getRotation(block));
          centerBarrelEntity(entity, type);
        } catch {}
      }
    }
  }
}

function queueBarrelRepairScanAroundPlayers() {
  const seenThisPass = new Set();

  for (const player of world.getPlayers()) {
    let dimension;
    let base;
    try {
      dimension = player.dimension;
      base = {
        x: Math.floor(player.location.x),
        y: Math.floor(player.location.y),
        z: Math.floor(player.location.z)
      };
    } catch {
      continue;
    }

    for (let x = base.x - REPAIR_SCAN_RADIUS; x <= base.x + REPAIR_SCAN_RADIUS; x++) {
      for (let y = base.y - REPAIR_SCAN_RADIUS; y <= base.y + REPAIR_SCAN_RADIUS; y++) {
        for (let z = base.z - REPAIR_SCAN_RADIUS; z <= base.z + REPAIR_SCAN_RADIUS; z++) {
          const key = `${dimension.id}:${x}:${y}:${z}`;
          if (seenThisPass.has(key) || queuedRepairKeys.has(key)) continue;
          seenThisPass.add(key);
          queuedRepairKeys.add(key);
          queuedRepairChecks.push({ dimension, location: { x, y, z }, key });
        }
      }
    }
  }
}

function processQueuedBarrelRepairChecks() {
  for (let i = 0; i < REPAIR_SCAN_BATCH_SIZE && queuedRepairChecks.length > 0; i++) {
    const entry = queuedRepairChecks.shift();
    queuedRepairKeys.delete(entry.key);

    try {
      ensureBarrelEntityForBlock(entry.dimension.getBlock(entry.location), entry.dimension);
    } catch {}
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

world.afterEvents.playerInteractWithEntity.subscribe(({ target }) => {
  if (!target || !BARREL_ENTITY_IDS.has(target.typeId)) return;

  const type = getBarrelTypeFromEntityId(target.typeId);
  if (type) setBarrelNameTag(target, type);

  target.triggerEvent("better_containers:open");
  target.triggerEvent("better_containers:open_close");
});

world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleBarrelBreak(block, dimension, explodedBlockPermutation);
});

registerBarrelEntityRestoreEvents();

system.runInterval(processQueuedBarrelRepairChecks, 1);
system.runInterval(ensureBarrelNameTags, 100);
system.runInterval(queueBarrelRepairScanAroundPlayers, 100);
