import { InvalidEntityError, ItemStack, system, world } from "@minecraft/server";

const compact = "better_containers:container_layout_compact";
const expanded = "better_containers:container_layout_expanded";
const owner = "better_containers:layout_container";
export const layoutPreference = "better_containers:layout_expanded";

// Only called for registered containers. Legacy inventories have complete rows.
export function getLayoutSlot(container) {
  return container.size >= 37 && container.size % 9 === 1 ? container.size - 1 : undefined;
}

export function isLayoutItem(item) {
  return item?.typeId === compact || item?.typeId === expanded;
}

function writeLayout(entity, inventory, slot, isExpanded) {
  const typeId = isExpanded ? expanded : compact;
  const item = new ItemStack(typeId);
  item.setDynamicProperty(owner, entity.id);
  inventory.setItem(slot, item);
  entity.setDynamicProperty(layoutPreference, isExpanded);
}

export function ensureLayoutItem(entity) {
  const component = entity.getComponent("inventory");
  if (component?.canBeSiphonedFrom !== false) return false;
  const inventory = component.container;
  if (!inventory) return false;
  const slot = getLayoutSlot(inventory);
  if (slot === undefined) return true;
  const item = inventory.getItem(slot);
  if (item && !isLayoutItem(item)) {
    // An existing real item belongs to the user. Move it only if there is room.
    let free = 0;
    while (free < slot && inventory.getItem(free)) free++;
    if (free === slot) return true;
    inventory.moveItem(slot, free, inventory);
    if (inventory.getItem(slot)) return false;
  }
  if (isLayoutItem(item) && item.getDynamicProperty(owner) === entity.id) return true;
  const isExpanded = isLayoutItem(item)
    ? item.typeId === expanded
    : entity.getDynamicProperty(layoutPreference) === true;
  writeLayout(entity, inventory, slot, isExpanded);
  return true;
}

export function clearLayoutItem(entity) {
  const inventory = entity.getComponent("inventory")?.container;
  if (!inventory) return;
  const slot = getLayoutSlot(inventory);
  if (slot !== undefined && isLayoutItem(inventory.getItem(slot))) {
    inventory.setItem(slot, undefined);
  }
}

export function resetLayout(entity) {
  clearLayoutItem(entity);
  if (entity.getProperty("better_containers:is_opened") === true) {
    entity.triggerEvent("better_containers:close");
  }
}

export function initializeLayout(byEntity, hasSession) {
  world.afterEvents.entitySpawn.subscribe(event => handleDrop(event.entity, byEntity, hasSession));
  world.afterEvents.playerInventoryItemChange.subscribe(cleanPlayerSlot);
}

// Other packs can consume their own UI drops before this listener runs.
function handleDrop(dropped, byEntity, hasSession) {
  if (!dropped.isValid || dropped.typeId !== "minecraft:item") return;
  let item;
  try {
    item = dropped.getComponent("minecraft:item")?.itemStack;
  } catch (error) {
    if (error instanceof InvalidEntityError) return;
    throw error;
  }
  if (!isLayoutItem(item)) return;
  const id = item.getDynamicProperty(owner);
  const wasExpanded = item.typeId === expanded;
  const dimensionId = dropped.dimension.id;
  const dropLocation = dropped.location;
  dropped.remove();
  if (typeof id !== "string") return;
  system.run(() => {
    const entity = world.getEntity(id);
    if (!entity?.isValid || !byEntity.has(entity.typeId) || !hasSession(entity)) return;
    if (entity.dimension.id !== dimensionId) return;
    const { x, y, z } = entity.location;
    if ((dropLocation.x - x) ** 2 + (dropLocation.y - y) ** 2 + (dropLocation.z - z) ** 2 > 100) return;
    const component = entity.getComponent("inventory");
    if (component?.canBeSiphonedFrom !== false) return;
    const inventory = component.container;
    if (!inventory) return;
    const slot = getLayoutSlot(inventory);
    if (slot !== undefined && !inventory.getItem(slot) && entity.getDynamicProperty(layoutPreference) === wasExpanded) {
      writeLayout(entity, inventory, slot, !wasExpanded);
    }
  });
}

function cleanPlayerSlot({ player, slot, itemStack }) {
  if (!isLayoutItem(itemStack) || !player.isValid) return;
  const inventory = player.getComponent("inventory")?.container;
  if (inventory && slot >= 0 && slot < inventory.size && isLayoutItem(inventory.getItem(slot))) {
    inventory.setItem(slot, undefined);
  }
}
