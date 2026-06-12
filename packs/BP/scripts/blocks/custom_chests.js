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
  ensureChestHitboxes,
  ensureChestNameTags,
  findDoubleChestEntityAtBlock,
  registerChestEntityRestoreEvents,
  removeEntity,
  restoreDoubleChestHitbox,
  setChestNameTag,
  setChestProperties
} from "../containers/container_entities.js";

const REPAIR_SCAN_RADIUS = 8;
const REPAIR_SCAN_BATCH_SIZE = 128;
const queuedRepairChecks = [];
const queuedRepairKeys = new Set();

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

function queueChestRepairScanAroundPlayers() {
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

function processQueuedChestRepairChecks() {
  for (let i = 0; i < REPAIR_SCAN_BATCH_SIZE && queuedRepairChecks.length > 0; i++) {
    const entry = queuedRepairChecks.shift();
    queuedRepairKeys.delete(entry.key);

    try {
      ensureChestEntityForBlock(entry.dimension.getBlock(entry.location), entry.dimension);
    } catch {}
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
    system.runTimeout(() => restoreDoubleChestHitbox(sourceEntity), 2);
    return;
  }

  restoreDoubleChestHitbox(sourceEntity);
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
  if (type) setChestNameTag(target, type, DOUBLE_ENTITY_IDS.has(target.typeId));

  target.triggerEvent("better_containers:open");
  target.triggerEvent("better_containers:open_close");
});

world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleChestBreak(block, dimension, explodedBlockPermutation);
});

registerChestEntityRestoreEvents();

system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
  handleChestCompactState(id, sourceEntity);
});

system.runInterval(processQueuedChestRepairChecks, 1);
system.runInterval(ensureChestNameTags, 100);
system.runInterval(ensureChestHitboxes, 100);
system.runInterval(queueChestRepairScanAroundPlayers, 100);
