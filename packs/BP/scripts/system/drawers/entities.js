import { DRAWER_STORAGE_DEFINITIONS, ItemStorageManager } from "./itemStorageManager.js";

const DRAWER_ENTITY_ID = "better_containers:drawer_entity";
export const DRAWER_BLOCK_IDS = new Set(Object.keys(DRAWER_STORAGE_DEFINITIONS));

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

export function isDrawerFrontFace(block, blockFace) {
  const face = String(blockFace).toLowerCase();
  return OPPOSITE_DRAWER_FACES[face] === getDrawerRotation(block);
}

export function getDrawerEntities(block) {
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

export function removeDrawerEntity(entity) {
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
