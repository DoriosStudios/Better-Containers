import { getLayoutSlot, isLayoutItem } from "./containerLayout.js";

// Bedrock returns a detached ItemStack from getItem. Keep the original slot
// numbers, including holes, without cloning stacks or serializing their data.
export class ContainerInventory {
  constructor(entity) {
    const container = entity.getComponent("inventory")?.container;
    if (!container?.isValid) throw new Error("Container inventory is unavailable");
    this.container = container;
    this.size = getLayoutSlot(container) ?? container.size;
  }

  forEachItem(visit) {
    // Count physical stacks, including any real item a hopper put in the extra slot.
    let remaining = this.container.size - this.container.emptySlotsCount;
    if (!remaining) return;
    const first = this.container.firstItem();
    for (let slot = first; slot < this.container.size; slot++) {
      const item = this.container.getItem(slot);
      if (!item) continue;
      if (!isLayoutItem(item)) visit(item, slot);
      if (--remaining === 0) return;
    }
    throw new Error("Could not read every occupied slot");
  }

  snapshot() {
    const items = new Array(this.size);
    this.forEachItem((item, slot) => { items[slot] = item; });
    return items;
  }

  // Stage both halves in a fresh double. The originals stay intact until
  // every write succeeds, so a failed join can discard just the new entity.
  copyTo(double, offset) {
    if (double.size !== this.size * 2) throw new Error("Unexpected double chest size");
    this.forEachItem((item, slot) => {
      // Never put overflow in the other half or discard it during a join.
      if (slot >= this.size) throw new Error("Layout slot contains a stored item");
      double.container.setItem(offset + slot, item);
    });
  }

  restore(items) {
    if (this.size !== items.length && this.container.size !== items.length) {
      throw new Error("Container size changed");
    }
    items.forEach((item, slot) => {
      if (item) this.container.setItem(slot, item);
    });
  }
}

// A retry must only spawn items that haven't already reached the world.
export function dropInventoryItems(dimension, items, location) {
  items.forEach((item, slot) => {
    if (!item) return;
    dimension.spawnItem(item, location);
    items[slot] = undefined;
  });
}
