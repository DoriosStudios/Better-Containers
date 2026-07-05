import { system, world } from "@minecraft/server";
import {
  CHEST_BLOCK_IDS,
  CHEST_COMPONENT_ID,
  DOUBLE_ENTITY_IDS,
  SINGLE_ENTITY_IDS,
  getChestDefinition,
  getChestTypeFromBlockId,
  getChestTypeFromEntityId
} from "../containers/chest_definitions.js";
import {
  clearInventory,
  dropInventory,
  dropInventoryItems,
  restoreInventory,
  snapshotInventory,
  splitDoubleChestInventory
} from "../containers/container_inventory.js";
import {
  getCenteredSingleEntityLocation,
  getDoubleBlockPositions,
  getDoubleSideDirections,
  getRotation,
  getSingleChestTag,
  setSelectionForBlocks
} from "../containers/container_locations.js";
import {
  createDoubleChestEntity,
  createSingleChestEntity,
  centerSingleChestEntity,
  findDoubleChestEntityAtBlock,
  normalizeChestEntity,
  registerChestEntityRestoreEvents,
  removeEntity,
  setChestNameTag,
  setChestProperties
} from "../containers/container_entities.js";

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

  const definition = getChestDefinition(type);
  const location = block.location;
  const singleTag = getSingleChestTag(type, location);

  for (const entity of dimension.getEntities({ tags: [singleTag] })) {
    dropInventory(entity);
    removeEntity(entity);
  }

  const doubleChest = findDoubleChestEntityAtBlock(dimension, type, location);
  if (!doubleChest) return;

  const { entity, locationA, locationB, otherLocation } = doubleChest;
  const otherBlock = otherLocation ? dimension.getBlock(otherLocation) : undefined;
  const items = snapshotInventory(entity);

  if (otherLocation && otherBlock?.typeId === brokenTypeId) {
    const { remainingItems, brokenItems } = splitDoubleChestInventory(items, locationA, locationB, otherLocation);
    const newSingleEntity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(otherLocation));

    if (newSingleEntity) {
      newSingleEntity.setProperty?.("better_containers:rotation", getRotation(otherBlock));
      setChestProperties(newSingleEntity, type);
      setChestNameTag(newSingleEntity, type, false);
      newSingleEntity.addTag(getSingleChestTag(type, otherLocation));
      newSingleEntity.triggerEvent("better_containers:open_close");
      centerSingleChestEntity(newSingleEntity, type);
      system.runTimeout(() => {
        centerSingleChestEntity(newSingleEntity, type);
      }, 1);
      restoreInventory(newSingleEntity, remainingItems, {
        dropLocation: getCenteredSingleEntityLocation(otherLocation)
      });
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

function handleChestCompactState(id, sourceEntity) {
  if (!sourceEntity || (id !== "better_containers:compact" && id !== "better_containers:normal")) return;
  if (!DOUBLE_ENTITY_IDS.has(sourceEntity.typeId)) return;

  if (id === "better_containers:compact") {
    setSelectionForBlocks(sourceEntity.dimension, getDoubleBlockPositions(sourceEntity), false);
    system.runTimeout(() => {
      setSelectionForBlocks(sourceEntity.dimension, getDoubleBlockPositions(sourceEntity), true);
    }, 2);
    return;
  }

  setSelectionForBlocks(sourceEntity.dimension, getDoubleBlockPositions(sourceEntity), true);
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

world.afterEvents.entityContainerOpened.subscribe(({ entity }) => {
  if (!entity) return;
  if (!SINGLE_ENTITY_IDS.has(entity.typeId) && !DOUBLE_ENTITY_IDS.has(entity.typeId)) return;

  normalizeChestEntity(entity);
  const type = getChestTypeFromEntityId(entity.typeId);
  if (type) setChestNameTag(entity, type, DOUBLE_ENTITY_IDS.has(entity.typeId));

  entity.triggerEvent("better_containers:open");
  entity.triggerEvent("better_containers:open_close");
});

world.afterEvents.entityLoad.subscribe(({ entity }) => {
  normalizeChestEntity(entity);
});

world.afterEvents.entitySpawn.subscribe(({ entity }) => {
  normalizeChestEntity(entity);
});

world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleChestBreak(block, dimension, explodedBlockPermutation);
});

registerChestEntityRestoreEvents();

system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
  handleChestCompactState(id, sourceEntity);
});
