import { GameMode, ItemLockMode, ItemStack, ScriptEventSource, system, world } from "@minecraft/server";
import { findDrawerEntity } from "./entities.js";
import { ItemStorageManager } from "./itemStorageManager.js";

const EVENT = "better_containers:distribution_pad_deposit";
const RESULT = "utilitycraft:distribution_pad_result";
const integerPosition = origin => origin && [origin.x, origin.y, origin.z].every(Number.isInteger);

export function initializeDistributionPad() {
  system.afterEvents.scriptEventReceive.subscribe(deposit, { namespaces: ["better_containers"] });
}

function deposit(event) {
  if (event.id !== EVENT || event.sourceType !== ScriptEventSource.Server) return;
  let request;
  try {
    request = JSON.parse(event.message);
  } catch {
    return;
  }
  const { player: id, origin, slots, drawers, silent, notice, batch, expected } = request ?? {};
  const sendsResult = Number.isSafeInteger(notice) && notice > 0;
  if (typeof id !== "string" || !integerPosition(origin) ||
      !Array.isArray(slots) || slots.length > 36 ||
      !Array.isArray(drawers) || drawers.length > 32) return;
  const player = world.getEntity(id);
  if (player?.typeId !== "minecraft:player" || player.getGameMode() === GameMode.Spectator ||
      (!sendsResult && player.isSneaking)) return;
  const { dimension, location } = player;
  if (Math.abs(location.x - origin.x - 0.5) > 2 ||
      Math.abs(location.y - origin.y) > 2 || Math.abs(location.z - origin.z - 0.5) > 2) return;
  if (dimension.getBlock(origin)?.typeId !== "utilitycraft:distribution_pad") return;
  const inventory = player.getComponent("minecraft:inventory")?.container;
  if (!inventory?.isValid) return;

  const pending = new Map();
  for (const slot of slots) {
    if (!Number.isInteger(slot) || slot < (sendsResult ? 9 : 0) ||
        slot >= inventory.size || pending.has(slot)) continue;
    const item = inventory.getItem(slot);
    if (!item?.isStackable || item.lockMode !== ItemLockMode.none || item.keepOnDeath ||
        (expected && (item.typeId !== expected.typeId || item.amount > expected.amount)) ||
        !item.isStackableWith(new ItemStack(item.typeId))) continue;
    pending.set(slot, item);
  }
  const deposited = new Map();
  for (const offset of drawers) {
    if (!pending.size) break;
    if (!Array.isArray(offset) || offset.length !== 3 || !offset.every(Number.isInteger)) continue;
    const [x, y, z] = offset;
    if (x * x + z * z > 225 || Math.abs(y) > 5) continue;
    const block = dimension.getBlock({ x: origin.x + x, y: origin.y + y, z: origin.z + z });
    if (!block || !ItemStorageManager.supports(block.typeId)) continue;
    const entity = findDrawerEntity(block);
    if (!entity) continue;
    const storage = new ItemStorageManager(block, entity, { syncDisplay: false });
    const indices = new Map();
    for (let index = 0; index < storage.getTypeSlotCount(); index++) {
      const type = storage.getType(index);
      if (type && storage.getAmount(index) > 0) indices.set(type, index);
    }
    for (const [slot, item] of pending) {
      const index = indices.get(item.typeId);
      if (index === undefined) continue;
      const inserted = storage.insert(item.typeId, item.amount, { indices: [index] });
      if (!inserted) continue;
      const remainder = inserted === item.amount ? undefined : item.clone();
      if (remainder) remainder.amount -= inserted;
      try {
        inventory.setItem(slot, remainder);
      } catch (error) {
        storage.extract(index, inserted, { exact: true });
        throw error;
      }
      if (remainder) pending.set(slot, remainder);
      else pending.delete(slot);
      deposited.set(item.typeId, (deposited.get(item.typeId) ?? 0) + inserted);
    }
  }
  if (sendsResult && Number.isInteger(batch)) {
    const amounts = Array.from(deposited, ([type, amount]) => ({ type, amount }));
    system.sendScriptEvent(RESULT, JSON.stringify({ notice, playerId: id, batch, amounts }));
  } else if (sendsResult) {
    for (const [type, amount] of deposited) {
      system.sendScriptEvent(RESULT, JSON.stringify({ notice, playerId: id, type, amount }));
    }
  } else if (deposited.size && silent !== true) {
    player.playSound("random.pop", { pitch: 0.85, volume: 0.5 });
  }
}
