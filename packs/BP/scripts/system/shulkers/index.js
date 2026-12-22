import { EquipmentSlot, GameMode, system } from "@minecraft/server";
import { ContainerType, getRotation } from "../container.js";
import { ContainerInventory } from "../inventory.js";
import { recovery } from "../recovery.js";
import { resetLayout } from "../containerLayout.js";
import { openSession } from "../sessions.js";
import { createShulkerItem, getShulkerStructureKeyFromItem } from "./item.js";
import { saveShulkerStructure, placeShulkerStructure, deleteShulkerStructure } from "./structures.js";
import { rejectNestedShulkerItems, rememberOpenedShulkerEntity, forgetOpenedShulkerEntity } from "./nesting.js";

const SHULKER_FACE_DIRECTIONS = {
  down: "up",
  east: "west",
  north: "south",
  south: "north",
  up: "down",
  west: "east"
};

function placementKey(block) {
  const { x, y, z } = block.location;
  return `${block.dimension.id}:${x}:${y}:${z}`;
}

function getMainhandItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
  } catch {
    return undefined;
  }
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

export class Shulker extends ContainerType {
  constructor(config) {
    super(config);
    this.placements = new Map();
  }

  beforePlace(event) {
    orientShulkerPlacementToFace(event);
    const structureKey = getShulkerStructureKeyFromItem(getMainhandItem(event.player));
    if (!structureKey) return;
    const key = placementKey(event.block);
    this.placements.set(key, structureKey);
    system.runTimeout(() => {
      if (this.placements.get(key) === structureKey) this.placements.delete(key);
    }, 20);
  }

  place(block, dimension) {
    const key = placementKey(block);
    const structureKey = this.placements.get(key);
    if (!structureKey) return super.place(block, dimension);

    this.placements.delete(key);
    const existing = this.find(dimension, block.location);
    if (existing) this.remove(existing);
    const rotation = getRotation(block);
    if (!placeShulkerStructure(this, dimension, block.location, rotation, structureKey)) {
      this.spawn(dimension, block.location, rotation);
    }
  }

  open(event) {
    const player = openSession(event, this.config.openSound);
    rememberOpenedShulkerEntity(player, event.entity);
    this.normalize(event.entity);
    rejectNestedShulkerItems(event.entity, player ? [player] : undefined);
    return player;
  }

  close(event) {
    const player = super.close(event);
    forgetOpenedShulkerEntity(player, event.entity);
    return player;
  }

  breakBlock(block, dimension, player) {
    const entity = this.find(dimension, block.location);
    if (entity) {
      rejectNestedShulkerItems(entity, player ? [player] : undefined);
      resetLayout(entity);
    }
    const items = entity ? new ContainerInventory(entity).snapshot() : [];
    const rotation = entity?.getProperty("better_containers:rotation") ?? getRotation(block);
    const hasItems = items.some(Boolean);
    const structureKey = hasItems && entity
      ? saveShulkerStructure(this, entity, rotation, block.location)
      : undefined;
    if (isCreativePlayer(player) && !hasItems) {
      if (entity) this.remove(entity);
      return;
    }

    const location = block.location;
    if (entity) this.remove(entity);
    // Vanilla creates its empty drop after the break callback.
    system.run(() => recovery.restore(this, {
      dimension, location, broken: location, inventory: items, structureKey
    }));
  }

  dropMissing(record) {
    const { dimension, structureKey, inventory } = record;
    const item = createShulkerItem(this.config.material, { structureKey, items: inventory });
    if (!item) {
      deleteShulkerStructure(structureKey);
      return super.dropMissing(record);
    }
    if (!structureKey) super.dropMissing(record);
    const location = this.center(record.location);
    if (record.broken) removeEmptyVanillaDrop(dimension, location, this.config.blockId);
    dimension.spawnItem(item, location);
  }
}
