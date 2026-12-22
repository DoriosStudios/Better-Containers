import { ContainerInventory, dropInventoryItems } from "./inventory.js";
import { openSession, closeSession } from "./sessions.js";
import { layoutPreference } from "./containerLayout.js";
import { recovery } from "./recovery.js";

export function getRotation(block) {
  return block.permutation.getState("minecraft:facing_direction")
    ?? block.permutation.getState("minecraft:cardinal_direction")
    ?? "south";
}

export function parseLocation(value) {
  const [x, y, z] = value.split("_").map(Number);
  if ([x, y, z].every(Number.isFinite)) return { x, y, z };
}

export function sameLocation(a, b) {
  return a?.x === b.x && a?.y === b.y && a?.z === b.z;
}

export function moveEntity(entity, target) {
  try {
    const { x, y, z } = entity.location;
    if (Math.abs(x - target.x) <= 0.01 && Math.abs(y - target.y) <= 0.01 &&
        Math.abs(z - target.z) <= 0.01) return;
    entity.teleport(target);
  } catch {}
}

// One handler per material and family. Placed blocks keep their state on
// their own entities, never on these shared handlers.
export class ContainerType {
  constructor(config) {
    this.config = config;
    this.tagPrefix = `${config.kind}_${config.material}_at_`;
  }

  center({ x, y, z }) {
    return { x: x + 0.5, y: y + this.config.offset, z: z + 0.5 };
  }

  // Standard interaction boxes extend upwards from the entity's feet.
  anchor({ x, y, z }) {
    return { x: x + 0.5, y, z: z + 0.5 };
  }

  tag({ x, y, z }) {
    return this.tagPrefix + `${x}_${y}_${z}`;
  }

  location(entity) {
    const tag = entity.getTags().find(value => value.startsWith(this.tagPrefix));
    if (tag) return parseLocation(tag.slice(this.tagPrefix.length));
  }

  clearTags(entity) {
    try {
      for (const tag of entity.getTags()) {
        if (tag.startsWith(this.config.kind + "_")) entity.removeTag(tag);
      }
    } catch {}
  }

  setTitle(entity, title = this.config.title) {
    try {
      if (entity.nameTag !== title) entity.nameTag = title;
    } catch {}
  }

  bind(entity, location, rotation) {
    entity.setProperty("better_containers:rotation", rotation);
    this.setTitle(entity);
    this.clearTags(entity);
    entity.addTag(this.tag(location));
    moveEntity(entity, this.anchor(location));
  }

  find(dimension, location) {
    const nearby = dimension.getEntities({
      type: this.config.entityId, location: this.center(location), maxDistance: 1
    });
    return nearby.find(entity => sameLocation(this.location(entity), location));
  }

  normalize(entity) {
    this.setTitle(entity);
    try {
      const { x, y, z } = entity.location;
      const location = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) };
      const block = entity.dimension.getBlock(location);
      if (block?.typeId === this.config.blockId) {
        this.bind(entity, location, getRotation(block));
      } else {
        const saved = this.location(entity);
        if (saved) moveEntity(entity, this.anchor(saved));
      }
    } catch {}
  }

  spawn(dimension, location, rotation) {
    const entity = dimension.spawnEntity(this.config.entityId, this.anchor(location));
    if (entity) this.bind(entity, location, rotation);
    return entity;
  }

  place(block, dimension) {
    const existing = this.find(dimension, block.location);
    if (existing) this.bind(existing, block.location, getRotation(block));
    else this.spawn(dimension, block.location, getRotation(block));
  }

  breakBlock(block, dimension) {
    const entity = this.find(dimension, block.location);
    if (entity) recovery.capture(this, entity, block.location);
  }

  remove(entity) {
    recovery.remove(entity);
  }

  open(event) {
    this.normalize(event.entity);
    return openSession(event, this.config.openSound);
  }

  close(event) {
    return closeSession(event, this.config.closeSound);
  }

  capture(entity) {
    const location = this.location(entity);
    if (!location) return;
    return {
      dimension: entity.dimension,
      location,
      rotation: entity.getProperty("better_containers:rotation") ?? "south"
    };
  }

  dropMissing(record) {
    dropInventoryItems(record.dimension, record.inventory, this.center(record.location));
  }

  // Only write to a new entity. A container that has already returned can
  // have newer contents, and must never be cleared by a delayed snapshot.
  restoreNew(entity, inventory, expanded) {
    if (!entity) throw new Error("Could not spawn container");
    try {
      new ContainerInventory(entity).restore(inventory);
      if (expanded !== undefined) entity.setDynamicProperty(layoutPreference, expanded);
    } catch (error) {
      this.remove(entity);
      throw error;
    }
  }

  restore(record) {
    const { dimension, location, rotation, inventory } = record;
    if (record.broken || dimension.getBlock(location)?.typeId !== this.config.blockId) {
      this.dropMissing(record);
    } else if (!this.find(dimension, location)) {
      this.restoreNew(this.spawn(dimension, location, rotation), inventory, record.expanded);
    }
  }
}

// Barrels also repair a missing entity when the block is used.
export class Barrel extends ContainerType {
  ensure(block) {
    if (!this.find(block.dimension, block.location)) {
      this.spawn(block.dimension, block.location, getRotation(block));
    }
  }
}
