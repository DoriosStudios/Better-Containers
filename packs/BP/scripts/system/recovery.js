import { system } from "@minecraft/server";
import { layoutPreference } from "./containerLayout.js";
import { ContainerInventory } from "./inventory.js";
import { forgetContainerOpenState } from "./sessions.js";

function key(container, dimension, location) {
  return dimension.id + ":" + container.tag(location);
}

export class ContainerRecovery {
  constructor() {
    this.pending = new Map();
    this.removing = new Set();
  }

  remove(entity) {
    // entityRemove fires synchronously inside remove().
    const id = entity.id;
    forgetContainerOpenState(entity);
    this.removing.add(id);
    try {
      entity.remove();
    } finally {
      this.removing.delete(id);
    }
  }

  // Both halves can wake the same pending operation after a long unload.
  resume(container, dimension, location) {
    if (!this.pending.size) return false;
    const attempt = this.pending.get(key(container, dimension, location));
    if (!attempt) return false;
    return attempt(0);
  }

  capture(container, entity, broken) {
    if (this.removing.has(entity.id)) return;
    forgetContainerOpenState(entity);
    const dimension = entity.dimension;
    // Bedrock persists the original entity on a normal chunk unload.
    if (!broken && !dimension.isChunkLoaded(entity.location)) return;

    let record;
    try {
      record = container.capture(entity);
      if (!record) return;
      // entityDie and entityRemove can report the same inventory.
      if (this.pending.size && this.pending.has(key(container, dimension, record.location))) return;
      record.expanded = entity.getDynamicProperty(layoutPreference);
      record.inventory = new ContainerInventory(entity).snapshot();
      if (broken) {
        record.broken = broken;
        this.remove(entity);
      }
    } catch (error) {
      console.warn(`[Better Containers] Could not capture ${container.config.entityId}: ${error}`);
      return;
    }
    this.restore(container, record);
  }

  restore(container, record) {
    const { dimension, location, other } = record;
    const primary = key(container, dimension, location);
    const secondary = other && key(container, dimension, other);
    const attempt = retries => {
      if (this.pending.get(primary) !== attempt) return;
      try {
        if (dimension.isChunkLoaded(location) && (!other || dimension.isChunkLoaded(other))) {
          container.restore(record);
          this.pending.delete(primary);
          if (secondary) this.pending.delete(secondary);
          // A finished drop leaves the position free for a new placement.
          return !record.broken;
        }
      } catch (error) {
        if (!retries) console.warn(`[Better Containers] Could not restore ${primary}: ${error}`);
      }
      // After a short grace period, wait for use of the block. Never poll
      // absent chunks indefinitely or force them to load.
      if (retries) system.runTimeout(() => attempt(retries - 1), 20);
      return true;
    };
    this.pending.set(primary, attempt);
    if (secondary) this.pending.set(secondary, attempt);
    if (record.broken) attempt(5);
    else system.runTimeout(() => attempt(5), 1);
  }
}

export const recovery = new ContainerRecovery();
