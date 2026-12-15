import { StructureSaveMode, world } from "@minecraft/server";
import { SHULKER_STRUCTURE_COUNTER_PROPERTY } from "../config.js";
import { moveEntity } from "../container.js";
import { getShulkerStructureKeyFromIndex } from "./item.js";

const SHULKER_STRUCTURE_STORAGE_TAG_PREFIX = "shulker_structure_";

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

export function deleteShulkerStructure(structureKey) {
  if (!structureKey) return false;

  try {
    return world.structureManager.delete(structureKey);
  } catch {
    return false;
  }
}

export function saveShulkerStructure(container, entity, rotation, sourceLocation) {
  const structureKey = createUniqueShulkerStructureKey();
  const storageBlockLocation = getShulkerStorageBlockLocation(entity.dimension, sourceLocation);

  try {
    container.clearTags(entity);
    entity.addTag(getShulkerStructureStorageTag(structureKey));
    entity.setProperty("better_containers:rotation", rotation);
    container.setTitle(entity);
    moveEntity(entity, container.center(storageBlockLocation));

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

export function placeShulkerStructure(container, dimension, location, rotation, structureKey) {
  const query = {
    type: container.config.entityId,
    location: container.center(location),
    maxDistance: 2
  };
  try {
    const before = new Set(dimension.getEntities(query).map(entity => entity.id));
    world.structureManager.place(structureKey, dimension, location, {
      includeBlocks: false, includeEntities: true
    });
    const entity = dimension.getEntities(query).find(candidate => !before.has(candidate.id));
    if (!entity) return;
    container.bind(entity, location, rotation);
    deleteShulkerStructure(structureKey);
    return entity;
  } catch {
    return undefined;
  }
}
