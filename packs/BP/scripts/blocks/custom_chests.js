import { system, world } from "@minecraft/server";

const CHEST_DEFINITIONS = {
  iron: {
    blockId: "better_containers:iron_chest",
    singleEntityId: "better_containers:iron_chest_entity",
    doubleEntityId: "better_containers:iron_double_chest_entity"
  },
  gold: {
    blockId: "better_containers:gold_chest",
    singleEntityId: "better_containers:gold_chest_entity",
    doubleEntityId: "better_containers:gold_double_chest_entity"
  },
  emerald: {
    blockId: "better_containers:emerald_chest",
    singleEntityId: "better_containers:emerald_chest_entity",
    doubleEntityId: "better_containers:emerald_double_chest_entity"
  },
  diamond: {
    blockId: "better_containers:diamond_chest",
    singleEntityId: "better_containers:diamond_chest_entity",
    doubleEntityId: "better_containers:diamond_double_chest_entity"
  },
  netherite: {
    blockId: "better_containers:netherite_chest",
    singleEntityId: "better_containers:netherite_chest_entity",
    doubleEntityId: "better_containers:netherite_double_chest_entity"
  }
};

const CHEST_COMPONENT_ID = "better_containers:chest";
const CHEST_TYPES = Object.keys(CHEST_DEFINITIONS);
const CHEST_BLOCK_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].blockId));
const SINGLE_ENTITY_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].singleEntityId));
const DOUBLE_ENTITY_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].doubleEntityId));
const CHEST_UI_KEYS = {
  iron: { single: "\u00a7i\u00a7s\u00a7c", double: "\u00a7i\u00a7d\u00a7c" },
  gold: { single: "\u00a7g\u00a7s\u00a7c", double: "\u00a7g\u00a7d\u00a7c" },
  emerald: { single: "\u00a7e\u00a7s\u00a7c", double: "\u00a7e\u00a7d\u00a7c" },
  diamond: { single: "\u00a7d\u00a7s\u00a7c", double: "\u00a7d\u00a7d\u00a7c" },
  netherite: { single: "\u00a7n\u00a7s\u00a7c", double: "\u00a7n\u00a7d\u00a7c" }
};
const DIMENSION_IDS = ["overworld", "nether", "the_end"];
const killedChestRestores = new Map();
const suppressedChestRestoreKeys = new Set();

function getChestTypeFromBlockId(blockId) {
  return CHEST_TYPES.find((type) => CHEST_DEFINITIONS[type].blockId === blockId);
}

function getChestTypeFromEntityId(entityId) {
  return CHEST_TYPES.find((type) => {
    const definition = CHEST_DEFINITIONS[type];
    return definition.singleEntityId === entityId || definition.doubleEntityId === entityId;
  });
}

function getSingleChestTag(type, location) {
  return `chest_${type}_at_${location.x}_${location.y}_${location.z}`;
}

function getDoubleChestTag(type, locationA, locationB) {
  return `chest_${type}_double_at_${locationA.x}_${locationA.y}_${locationA.z}_and_${locationB.x}_${locationB.y}_${locationB.z}`;
}

function parseLocationKey(value) {
  const [x, y, z] = value.split("_").map(Number);
  if (![x, y, z].every(Number.isFinite)) return undefined;
  return { x, y, z };
}

function parseSingleChestTag(type, tag) {
  const prefix = `chest_${type}_at_`;
  if (!tag.startsWith(prefix)) return undefined;
  return parseLocationKey(tag.slice(prefix.length));
}

function parseDoubleChestTag(type, tag) {
  const prefix = `chest_${type}_double_at_`;
  if (!tag.startsWith(prefix)) return undefined;

  const [first, second] = tag.slice(prefix.length).split("_and_");
  if (!first || !second) return undefined;

  const locationA = parseLocationKey(first);
  const locationB = parseLocationKey(second);
  if (!locationA || !locationB) return undefined;

  return { locationA, locationB };
}

function locationsEqual(a, b) {
  return a?.x === b?.x && a?.y === b?.y && a?.z === b?.z;
}

function getRotation(block) {
  return block.permutation.getState?.("minecraft:cardinal_direction") ?? "south";
}

function getDoubleSideDirections(rotation) {
  return rotation === "north" || rotation === "south"
    ? [{ dx: 1, dz: 0 }, { dx: -1, dz: 0 }]
    : [{ dx: 0, dz: 1 }, { dx: 0, dz: -1 }];
}

function getDoubleBlockPositions(entity) {
  const { x, y, z } = entity.location;
  const rotation = entity.getProperty?.("better_containers:rotation");
  const iy = Math.floor(y);
  const cx = x - 0.5;
  const cz = z - 0.5;

  if (rotation === "north" || rotation === "south") {
    const bz = Math.round(cz);
    return [
      { x: Math.round(cx - 0.5), y: iy, z: bz },
      { x: Math.round(cx + 0.5), y: iy, z: bz }
    ];
  }

  if (rotation === "west" || rotation === "east") {
    const bx = Math.round(cx);
    return [
      { x: bx, y: iy, z: Math.round(cz - 0.5) },
      { x: bx, y: iy, z: Math.round(cz + 0.5) }
    ];
  }

  return [
    { x: Math.round(cx - 0.5), y: iy, z: Math.round(cz) },
    { x: Math.round(cx + 0.5), y: iy, z: Math.round(cz) }
  ];
}

function setSelectionForBlocks(dimension, positions, value) {
  for (const position of positions) {
    try {
      const block = dimension.getBlock(position);
      if (!block || !CHEST_BLOCK_IDS.has(block.typeId)) continue;
      block.setPermutation(block.permutation.withState("better_containers:selection", value));
    } catch {}
  }
}

function getCenteredSingleEntityLocation(location) {
  return {
    x: location.x + 0.5,
    y: location.y + 0.25,
    z: location.z + 0.5
  };
}

function getCenteredDoubleEntityLocation(locationA, locationB) {
  return {
    x: (locationA.x + locationB.x) / 2 + 0.5,
    y: locationA.y + 0.25,
    z: (locationA.z + locationB.z) / 2 + 0.5
  };
}

function moveEntityToLocation(entity, location) {
  try {
    entity.teleport(location);
  } catch {}
}

function centerSingleChestEntity(entity, type) {
  try {
    ejectChestFromVehicle(entity);
    const location = entity.getTags().map((tag) => parseSingleChestTag(type, tag)).find(Boolean);
    if (!location) return;
    moveEntityToLocation(entity, getCenteredSingleEntityLocation(location));
  } catch {}
}

function centerDoubleChestEntity(entity, type) {
  try {
    ejectChestFromVehicle(entity);
    const taggedLocations = entity.getTags().map((tag) => parseDoubleChestTag(type, tag)).find(Boolean);
    const [locationA, locationB] = taggedLocations
      ? [taggedLocations.locationA, taggedLocations.locationB]
      : getDoubleBlockPositions(entity);
    moveEntityToLocation(entity, getCenteredDoubleEntityLocation(locationA, locationB));
  } catch {}
}

function ejectChestFromVehicle(entity) {
  try {
    const vehicle = entity.getComponent("minecraft:riding")?.entityRidingOn;
    vehicle?.getComponent("minecraft:rideable")?.ejectRider(entity);
    return Boolean(vehicle);
  } catch {
    return false;
  }
}

function getDoubleChestOrientationEvent(rotation) {
  return rotation === "north" || rotation === "south"
    ? "better_containers:north_south"
    : "better_containers:west_east";
}

function spawnDoubleChestEntity(dimension, entityId, locationA, locationB, rotation) {
  const spawnLocation = getCenteredDoubleEntityLocation(locationA, locationB);
  const spawnEvent = getDoubleChestOrientationEvent(rotation);

  try {
    return dimension.spawnEntity(entityId, spawnLocation, { spawnEvent });
  } catch {
    return undefined;
  }
}

function restoreDoubleChestHitbox(entity, rotation = entity.getProperty?.("better_containers:rotation") ?? "north") {
  entity.triggerEvent(getDoubleChestOrientationEvent(rotation));
  setSelectionForBlocks(entity.dimension, getDoubleBlockPositions(entity), true);
}

function transferInventory(fromEntity, toEntity) {
  try {
    const items = snapshotInventory(fromEntity);
    restoreInventoryOrDrop(toEntity, items, fromEntity.location);
  } catch {}
}

function transferInventoryAtOffset(fromEntity, toEntity, startSlot) {
  try {
    const items = snapshotInventory(fromEntity);
    restoreInventoryOrDropAtOffset(toEntity, items, startSlot, fromEntity.location);
  } catch {}
}

function restoreInventoryOrDrop(entity, items, dropLocation = entity.location) {
  restoreInventoryOrDropAtOffset(entity, items, 0, dropLocation);
}

function restoreInventoryOrDropAtOffset(entity, items, startSlot, dropLocation = entity.location) {
  try {
    const toInventory = entity.getComponent("inventory")?.container;
    if (!toInventory) {
      dropInventoryItems(entity.dimension, items, dropLocation);
      return;
    }

    const maxSlots = toInventory.size;

    for (let slot = 0; slot < items.length; slot++) {
      const item = items[slot];
      if (!item) continue;
      const itemStack = item?.clone?.() ?? item;
      const targetSlot = startSlot + slot;

      if (targetSlot < maxSlots) {
        try {
          toInventory.setItem(targetSlot, itemStack);
          continue;
        } catch {}
      }

      try {
        entity.dimension.spawnItem(itemStack?.clone?.() ?? itemStack, dropLocation);
      } catch {}
    }
  } catch {}
}

function clearInventory(entity) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return;

    for (let slot = 0; slot < container.size; slot++) {
      container.setItem(slot, undefined);
    }
  } catch {}
}

function dropInventory(entity, location = entity.location) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return;

    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item) continue;
      entity.dimension.spawnItem(item, location);
      container.setItem(slot, undefined);
    }
  } catch {}
}

function snapshotInventory(entity) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return [];

    const items = [];
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      items[slot] = item?.clone?.() ?? item;
    }
    return items;
  } catch {
    return [];
  }
}

function splitDoubleChestInventory(items, locationA, locationB, remainingLocation) {
  const halfSize = Math.floor(items.length / 2);
  const firstHalf = items.slice(0, halfSize);
  const secondHalf = items.slice(halfSize);

  if (locationsEqual(remainingLocation, locationA)) {
    return {
      remainingItems: firstHalf,
      brokenItems: secondHalf,
      brokenLocation: locationB
    };
  }

  return {
    remainingItems: secondHalf,
    brokenItems: firstHalf,
    brokenLocation: locationA
  };
}

function restoreInventory(entity, items) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return;

    for (let slot = 0; slot < container.size; slot++) {
      const item = items[slot];
      container.setItem(slot, item?.clone?.() ?? item);
    }

    for (let slot = container.size; slot < items.length; slot++) {
      const item = items[slot];
      if (!item) continue;
      entity.dimension.spawnItem(item?.clone?.() ?? item, entity.location);
    }
  } catch {}
}

function dropInventoryItems(dimension, items, location) {
  try {
    for (const item of items) {
      if (!item) continue;
      dimension.spawnItem(item?.clone?.() ?? item, location);
    }
  } catch {}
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

function removeEntity(entity) {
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
  const definition = CHEST_DEFINITIONS[record.type];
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
        restoreInventory(existingSingle, remainingItems);
        setSelectionForBlocks(dimension, [remainingLocation], false);
        return true;
      }

      const entity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(remainingLocation));
      if (!entity) return false;

      entity.setProperty?.("better_containers:rotation", record.rotation);
      setChestProperties(entity, record.type);
      entity.nameTag = getSingleChestNameTag(record.type);
      entity.addTag(remainingKey);
      entity.triggerEvent("better_containers:open_close");
      restoreInventory(entity, remainingItems);
      setSelectionForBlocks(dimension, [remainingLocation], false);
      return true;
    }

    const existing = findDoubleChestEntityAtBlock(dimension, record.type, record.locationA);
    if (existing?.entity) {
      restoreInventory(existing.entity, record.inventory);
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

    entity.setProperty?.("better_containers:rotation", record.rotation);
    setChestProperties(entity, record.type);
    entity.nameTag = getDoubleChestNameTag(record.type);
    entity.addTag(record.key);
    entity.triggerEvent("better_containers:open_close");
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
    restoreInventory(existing, record.inventory);
    return true;
  }

  const entity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(record.location));

  if (!entity) return false;

  entity.setProperty?.("better_containers:rotation", record.rotation);
  setChestProperties(entity, record.type);
  entity.nameTag = getSingleChestNameTag(record.type);
  entity.addTag(record.key);
  entity.triggerEvent("better_containers:open_close");
  restoreInventory(entity, record.inventory);
  setSelectionForBlocks(dimension, [record.location], false);
  return true;
}

function queueKilledChestRestore(record) {
  killedChestRestores.set(record.key, record);

  system.run(() => {
    const pendingRecord = killedChestRestores.get(record.key);
    if (!pendingRecord) return;
    if (recreateKilledChest(pendingRecord)) killedChestRestores.delete(record.key);
  });
}

function ensureChestNameTags() {
  for (const dimensionId of DIMENSION_IDS) {
    let dimension;
    try {
      dimension = world.getDimension(dimensionId);
    } catch {
      continue;
    }

    for (const type of CHEST_TYPES) {
      const definition = CHEST_DEFINITIONS[type];
      for (const entity of dimension.getEntities({ type: definition.singleEntityId })) {
        try {
          entity.nameTag = getSingleChestNameTag(type);
          if (ejectChestFromVehicle(entity)) centerSingleChestEntity(entity, type);
        } catch {}
      }

      for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
        try {
          entity.nameTag = getDoubleChestNameTag(type);
          if (ejectChestFromVehicle(entity)) {
            centerDoubleChestEntity(entity, type);
            restoreDoubleChestHitbox(entity);
          }
        } catch {}
      }
    }
  }
}

function ensureChestHitboxes() {
  for (const dimensionId of DIMENSION_IDS) {
    let dimension;
    try {
      dimension = world.getDimension(dimensionId);
    } catch {
      continue;
    }

    for (const type of CHEST_TYPES) {
      const definition = CHEST_DEFINITIONS[type];
      for (const entity of dimension.getEntities({ type: definition.singleEntityId })) {
        try {
          centerSingleChestEntity(entity, type);
          entity.triggerEvent("better_containers:normal");
          entity.triggerEvent("better_containers:open_close");
        } catch {}
      }

      for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
        try {
          centerDoubleChestEntity(entity, type);
          restoreDoubleChestHitbox(entity);
          entity.triggerEvent("better_containers:open_close");
        } catch {}
      }
    }
  }
}

function setChestProperties(entity, type) {
  entity.setProperty?.("better_containers:chest_type", type);
}

function getSingleChestNameTag(type) {
  return CHEST_UI_KEYS[type]?.single ?? "";
}

function getDoubleChestNameTag(type) {
  return CHEST_UI_KEYS[type]?.double ?? "";
}

function findDoubleChestEntityAtBlock(dimension, type, location) {
  const definition = CHEST_DEFINITIONS[type];
  if (!definition) return undefined;

  for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
    for (const tag of entity.getTags()) {
      const locations = parseDoubleChestTag(type, tag);
      if (!locations) continue;

      const { locationA, locationB } = locations;
      const firstMatches = locationsEqual(locationA, location);
      const secondMatches = locationsEqual(locationB, location);

      if (firstMatches || secondMatches) {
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

function createSingleChestEntity(block, dimension, type, rotation) {
  const definition = CHEST_DEFINITIONS[type];
  if (!definition) return;

  const location = block.location;
  const entity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(location));

  if (!entity) return;

  entity.setProperty?.("better_containers:rotation", rotation);
  setChestProperties(entity, type);
  entity.nameTag = getSingleChestNameTag(type);
  entity.addTag(getSingleChestTag(type, location));
  entity.triggerEvent("better_containers:open_close");

  try {
    block.setPermutation(block.permutation.withState("better_containers:selection", false));
  } catch {}
}

function createDoubleChestEntity(block, dimension, type, rotation, neighborLocation) {
  const definition = CHEST_DEFINITIONS[type];
  if (!definition) return;

  const location = block.location;
  const doubleEntity = spawnDoubleChestEntity(dimension, definition.doubleEntityId, location, neighborLocation, rotation);

  if (!doubleEntity) return;

  doubleEntity.setProperty?.("better_containers:rotation", rotation);
  setChestProperties(doubleEntity, type);
  doubleEntity.nameTag = getDoubleChestNameTag(type);
  doubleEntity.addTag(getDoubleChestTag(type, location, neighborLocation));
  doubleEntity.triggerEvent("better_containers:open_close");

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

function ensureChestEntityForBlock(block, dimension) {
  if (!block || !CHEST_BLOCK_IDS.has(block.typeId)) return;

  const type = getChestTypeFromBlockId(block.typeId);
  if (!type) return;

  const location = block.location;
  if (findDoubleChestEntityAtBlock(dimension, type, location)) return;
  if (dimension.getEntities({ tags: [getSingleChestTag(type, location)] })[0]) return;

  const rotation = getRotation(block);
  const sideDirections = getDoubleSideDirections(rotation);

  for (const { dx, dz } of sideDirections) {
    const neighbor = dimension.getBlock({ x: location.x + dx, y: location.y, z: location.z + dz });
    if (!neighbor || neighbor.typeId !== block.typeId) continue;
    if (getRotation(neighbor) !== rotation) continue;
    if (findDoubleChestEntityAtBlock(dimension, type, neighbor.location)) return;

    createDoubleChestEntity(block, dimension, type, rotation, neighbor.location);
    return;
  }

  createSingleChestEntity(block, dimension, type, rotation);
}

function ensureChestEntitiesAroundPlayers() {
  const radius = 8;
  const checkedBlocks = new Set();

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

    for (let x = base.x - radius; x <= base.x + radius; x++) {
      for (let y = base.y - radius; y <= base.y + radius; y++) {
        for (let z = base.z - radius; z <= base.z + radius; z++) {
          const key = `${dimension.id}:${x}:${y}:${z}`;
          if (checkedBlocks.has(key)) continue;
          checkedBlocks.add(key);

          try {
            ensureChestEntityForBlock(dimension.getBlock({ x, y, z }), dimension);
          } catch {}
        }
      }
    }
  }
}

function handleChestPlace(block, dimension) {
  if (!CHEST_BLOCK_IDS.has(block.typeId)) return;

  const location = block.location;
  const type = getChestTypeFromBlockId(block.typeId);
  if (!type) return;

  const rotation = getRotation(block);
  const sideDirections = getDoubleSideDirections(rotation);

  let neighborLocation;
  for (const { dx, dz } of sideDirections) {
    const neighbor = dimension.getBlock({ x: location.x + dx, y: location.y, z: location.z + dz });
    if (!neighbor || neighbor.typeId !== block.typeId) continue;
    if (getRotation(neighbor) !== rotation) continue;
    if (findDoubleChestEntityAtBlock(dimension, type, neighbor.location)) continue;

    neighborLocation = neighbor.location;
    break;
  }

  if (neighborLocation) {
    createDoubleChestEntity(block, dimension, type, rotation, neighborLocation);
    return;
  }

  createSingleChestEntity(block, dimension, type, rotation);
}

function handleChestBreak(block, dimension, brokenBlockPermutation) {
  const brokenTypeId = brokenBlockPermutation?.type?.id ?? brokenBlockPermutation?.typeId ?? block.typeId;
  if (!CHEST_BLOCK_IDS.has(brokenTypeId)) return;

  const type = getChestTypeFromBlockId(brokenTypeId);
  if (!type) return;

  const definition = CHEST_DEFINITIONS[type];
  const location = block.location;
  const singleTag = getSingleChestTag(type, location);

  for (const entity of dimension.getEntities({ tags: [singleTag] })) {
    dropInventory(entity);
    removeEntity(entity);
  }

  const doubleChest = findDoubleChestEntityAtBlock(dimension, type, location);
  if (!doubleChest) return;

  const { entity, locationA, locationB, otherLocation } = doubleChest;
  const otherBlock = dimension.getBlock(otherLocation);
  const items = snapshotInventory(entity);

  if (otherBlock?.typeId === brokenTypeId) {
    const { remainingItems, brokenItems } = splitDoubleChestInventory(items, locationA, locationB, otherLocation);
    const newSingleEntity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(otherLocation));

    if (newSingleEntity) {
      newSingleEntity.setProperty?.("better_containers:rotation", getRotation(otherBlock));
      setChestProperties(newSingleEntity, type);
      newSingleEntity.nameTag = getSingleChestNameTag(type);
      newSingleEntity.addTag(getSingleChestTag(type, otherLocation));
      newSingleEntity.triggerEvent("better_containers:open_close");
      restoreInventoryOrDrop(newSingleEntity, remainingItems, getCenteredSingleEntityLocation(otherLocation));
      dropInventoryItems(dimension, brokenItems, getCenteredSingleEntityLocation(location));
    } else {
      dropInventoryItems(dimension, items, entity.location);
    }

    setSelectionForBlocks(dimension, [otherLocation], false);
  } else {
    dropInventoryItems(dimension, items, entity.location);
  }

  clearInventory(entity);
  removeEntity(entity);
}

function handleChestExplode(block, dimension, explodedBlockPermutation) {
  handleChestBreak(block, dimension, explodedBlockPermutation);
}

function handleChestCompactState(id, sourceEntity) {
  if (!sourceEntity || (id !== "better_containers:compact" && id !== "better_containers:normal")) return;
  if (!DOUBLE_ENTITY_IDS.has(sourceEntity.typeId)) return;

  setSelectionForBlocks(
    sourceEntity.dimension,
    getDoubleBlockPositions(sourceEntity),
    id === "better_containers:normal"
  );
}

system.beforeEvents.startup.subscribe((event) => {
  event.blockComponentRegistry.registerCustomComponent(CHEST_COMPONENT_ID, {
    onPlace({ block, dimension }) {
      handleChestPlace(block, dimension);
    },
    onPlayerBreak({ block, dimension, brokenBlockPermutation }) {
      handleChestBreak(block, dimension, brokenBlockPermutation);
    }
  });
});

world.afterEvents.playerInteractWithEntity.subscribe(({ target }) => {
  if (!target) return;
  if (!SINGLE_ENTITY_IDS.has(target.typeId) && !DOUBLE_ENTITY_IDS.has(target.typeId)) return;

  const type = getChestTypeFromEntityId(target.typeId);
  if (type) {
    target.nameTag = SINGLE_ENTITY_IDS.has(target.typeId)
      ? getSingleChestNameTag(type)
      : getDoubleChestNameTag(type);
  }

  target.triggerEvent("better_containers:open");
  target.triggerEvent("better_containers:open_close");
});

world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleChestExplode(block, dimension, explodedBlockPermutation);
});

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

system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
  handleChestCompactState(id, sourceEntity);
});

system.runInterval(ensureChestNameTags, 1);
system.runInterval(ensureChestHitboxes, 20);
system.runInterval(ensureChestEntitiesAroundPlayers, 40);
