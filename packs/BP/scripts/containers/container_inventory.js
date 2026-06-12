import {
  getCenteredSingleEntityLocation,
  locationsEqual
} from "./container_locations.js";

export function snapshotInventory(entity) {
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

export function restoreInventory(entity, items, options = {}) {
  const { startSlot = 0, dropLocation = entity.location, clearFirst = false } = options;

  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) {
      dropInventoryItems(entity.dimension, items, dropLocation);
      return;
    }

    if (clearFirst) {
      for (let slot = 0; slot < container.size; slot++) {
        container.setItem(slot, undefined);
      }
    }

    for (let slot = 0; slot < items.length; slot++) {
      const item = items[slot];
      if (!item) continue;

      const targetSlot = startSlot + slot;
      const itemStack = item?.clone?.() ?? item;

      if (targetSlot < container.size) {
        try {
          container.setItem(targetSlot, itemStack);
          continue;
        } catch {}
      }

      try {
        entity.dimension.spawnItem(itemStack?.clone?.() ?? itemStack, dropLocation);
      } catch {}
    }
  } catch {}
}

export function clearInventory(entity) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return;

    for (let slot = 0; slot < container.size; slot++) {
      container.setItem(slot, undefined);
    }
  } catch {}
}

export function dropInventory(entity, location = entity.location) {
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

export function dropInventoryItems(dimension, items, location) {
  try {
    for (const item of items) {
      if (!item) continue;
      dimension.spawnItem(item?.clone?.() ?? item, location);
    }
  } catch {}
}

export function transferInventoryAtOffset(fromEntity, toEntity, startSlot) {
  try {
    restoreInventory(toEntity, snapshotInventory(fromEntity), {
      startSlot,
      dropLocation: fromEntity.location
    });
  } catch {}
}

export function splitDoubleChestInventory(items, locationA, locationB, remainingLocation) {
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

export function dropBrokenDoubleChestItems(dimension, items, locationA, locationB, remainingLocation) {
  const { brokenItems, brokenLocation } = splitDoubleChestInventory(items, locationA, locationB, remainingLocation);
  dropInventoryItems(dimension, brokenItems, getCenteredSingleEntityLocation(brokenLocation));
}
