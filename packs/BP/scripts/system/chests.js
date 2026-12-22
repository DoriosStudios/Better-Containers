import { system } from "@minecraft/server";
import { ContainerType, getRotation, moveEntity, sameLocation } from "./container.js";
import {
  getDoubleChestTag, getDoubleChestPartTag, parseDoubleChestTag,
  getDoubleSideDirections, getDoubleBlockPositions, getCenteredDoubleEntityLocation,
  getDoubleChestOrientationEvent
} from "./chestLayout.js";
import { ContainerInventory, dropInventoryItems } from "./inventory.js";
import { layoutPreference } from "./containerLayout.js";
import { recovery } from "./recovery.js";

function positionChest(entity, position) {
  try {
    const vehicle = entity.getComponent("minecraft:riding")?.entityRidingOn;
    vehicle?.getComponent("minecraft:rideable")?.ejectRider(entity);
    moveEntity(entity, position);
  } catch {}
}

export class Chest extends ContainerType {
  select(dimension, locations, double) {
    for (const location of locations) {
      try {
        const block = dimension.getBlock(location);
        if (block?.typeId !== this.config.blockId) continue;
        const state = "better_containers:selection";
        if (block.permutation.getState(state) !== double) {
          block.setPermutation(block.permutation.withState(state, double));
        }
      } catch {}
    }
  }

  pair(entity) {
    for (const tag of entity.getTags()) {
      const pair = parseDoubleChestTag(this.config.material, tag);
      if (pair) return pair;
    }
  }

  tagHalves(entity, a, b) {
    entity.addTag(getDoubleChestPartTag(this.config.material, a));
    entity.addTag(getDoubleChestPartTag(this.config.material, b));
  }

  findDouble(dimension, location) {
    const nearby = dimension.getEntities({
      type: this.config.doubleEntityId, location: this.center(location), maxDistance: 1
    });
    for (const entity of nearby) {
      const pair = this.pair(entity);
      if (pair && (sameLocation(pair.locationA, location) || sameLocation(pair.locationB, location))) {
        return entity;
      }
    }
  }

  bind(entity, a, rotation, b) {
    const double = !!b;
    entity.setProperty("better_containers:rotation", rotation);
    this.setTitle(entity, double ? this.config.doubleTitle : this.config.title);
    this.clearTags(entity);
    if (double) {
      entity.addTag(getDoubleChestTag(this.config.material, a, b));
      this.tagHalves(entity, a, b);
    } else {
      entity.addTag(this.tag(a));
    }
    positionChest(entity, double ? getCenteredDoubleEntityLocation(a, b) : this.anchor(a));
    this.select(entity.dimension, double ? [a, b] : [a], double);
  }

  normalize(entity) {
    const double = entity.typeId === this.config.doubleEntityId;
    this.setTitle(entity, double ? this.config.doubleTitle : this.config.title);
    try {
      const { x, y, z } = entity.location;
      let [a, b] = double ? getDoubleBlockPositions(entity) :
        [{ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }];
      const first = entity.dimension.getBlock(a);
      if (first?.typeId !== this.config.blockId) return;
      const rotation = getRotation(first);
      if (double) {
        const second = entity.dimension.getBlock(b);
        if (second?.typeId !== this.config.blockId || getRotation(second) !== rotation) return;
        // Slot ownership follows placement order, even when the two coordinates
        // returned by the hitbox are reversed on spawn, load or open.
        const saved = this.pair(entity);
        if (saved && sameLocation(saved.locationA, b) && sameLocation(saved.locationB, a)) {
          [a, b] = [b, a];
        }
      }
      this.bind(entity, a, rotation, b);
    } catch {}
  }

  // Recenter newly placed entities once after Bedrock resolves their hitbox.
  finalize(entity, a, rotation, b) {
    this.bind(entity, a, rotation, b);
    system.runTimeout(() => {
      try {
        if (b) {
          const pair = this.pair(entity);
          if (pair) positionChest(entity, getCenteredDoubleEntityLocation(pair.locationA, pair.locationB));
        } else {
          const location = this.location(entity);
          if (location) positionChest(entity, this.anchor(location));
        }
      } catch {}
    }, 1);
  }

  spawn(dimension, a, rotation, b) {
    let entity;
    if (b) {
      try {
        entity = dimension.spawnEntity(this.config.doubleEntityId, getCenteredDoubleEntityLocation(a, b), {
          spawnEvent: getDoubleChestOrientationEvent(rotation)
        });
      } catch { return; }
    } else {
      entity = dimension.spawnEntity(this.config.entityId, this.anchor(a));
    }
    if (entity) this.finalize(entity, a, rotation, b);
    return entity;
  }

  place(block, dimension) {
    const a = block.location;
    const rotation = getRotation(block);
    for (const { dx, dz } of getDoubleSideDirections(rotation)) {
      const neighbor = dimension.getBlock({ x: a.x + dx, y: a.y, z: a.z + dz });
      if (neighbor?.typeId !== block.typeId || getRotation(neighbor) !== rotation) continue;
      if (recovery.resume(this, dimension, neighbor.location) && !this.find(dimension, neighbor.location)) continue;
      if (this.findDouble(dimension, neighbor.location)) continue;
      this.join(dimension, a, neighbor.location, rotation);
      return;
    }
    const existing = this.find(dimension, a);
    if (existing) this.finalize(existing, a, rotation);
    else this.spawn(dimension, a, rotation);
  }

  join(dimension, a, b, rotation) {
    if (this.findDouble(dimension, a)) return;
    const first = this.find(dimension, a);
    const second = this.find(dimension, b);
    const double = this.spawn(dimension, a, rotation, b);
    try {
      if (!double) throw new Error("Could not create double chest");
      const target = new ContainerInventory(double);
      if (first) new ContainerInventory(first).copyTo(target, 0);
      if (second) new ContainerInventory(second).copyTo(target, target.size / 2);
      const expanded = second?.getDynamicProperty(layoutPreference) ?? first?.getDynamicProperty(layoutPreference);
      if (expanded !== undefined) double.setDynamicProperty(layoutPreference, expanded);
    } catch (error) {
      if (double) this.remove(double);
      this.select(dimension, [a, b], false);
      if (!first) this.spawn(dimension, a, rotation);
      if (!second) this.spawn(dimension, b, rotation);
      console.warn(`[Better Containers] Kept chests separate: ${error}`);
      return;
    }
    if (first) this.remove(first);
    if (second) this.remove(second);
  }

  breakBlock(block, dimension) {
    const location = block.location;
    const entity = this.find(dimension, location) ?? this.findDouble(dimension, location);
    if (entity) recovery.capture(this, entity, location);
  }

  capture(entity) {
    if (entity.typeId !== this.config.doubleEntityId) return super.capture(entity);
    const pair = this.pair(entity);
    if (!pair) return;
    return {
      dimension: entity.dimension,
      location: pair.locationA,
      other: pair.locationB,
      rotation: entity.getProperty("better_containers:rotation") ?? "north"
    };
  }

  restore(record) {
    const { dimension, location: a, other: b, rotation, inventory, broken } = record;
    if (!b) {
      if (!broken && this.findDouble(dimension, a)) return;
      return super.restore(record);
    }

    const remains = location => !sameLocation(broken, location)
      && dimension.getBlock(location)?.typeId === this.config.blockId;
    const first = remains(a);
    const second = remains(b);
    if (first && second) {
      if (!this.findDouble(dimension, a)) this.restoreNew(this.spawn(dimension, a, rotation, b), inventory, record.expanded);
      return;
    }

    if (first || second) {
      const remaining = first ? a : b;
      // A real overflow stack belongs to neither half and drops with the broken side.
      const half = Math.floor(inventory.length / 2);
      const start = first ? 0 : half;
      if (!this.find(dimension, remaining)) {
        this.restoreNew(this.spawn(dimension, remaining, rotation), inventory.slice(start, start + half), record.expanded);
      }
      // Once the surviving half is safe, only the broken side can drop.
      inventory.fill(undefined, start, start + half);
      dropInventoryItems(dimension, inventory, this.center(first ? b : a));
    } else {
      dropInventoryItems(dimension, inventory, getCenteredDoubleEntityLocation(a, b));
    }
  }
}
