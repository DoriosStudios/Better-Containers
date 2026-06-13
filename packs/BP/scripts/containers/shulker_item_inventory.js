import { ItemStack } from "@minecraft/server";
import {
  SHULKER_STRUCTURE_PROPERTY,
  getShulkerDefinition
} from "./shulker_definitions.js";

const MAX_LORE_ITEMS = 5;
const HIDDEN_LORE_COLOR = "\u00a70";

function getItemDisplayInfo(item) {
  try {
    if (item.nameTag) {
      return {
        name: item.nameTag,
        customName: true
      };
    }
  } catch {}

  try {
    const localizationKey = item.localizationKey ?? item.type?.localizationKey;
    if (localizationKey) {
      return {
        name: localizationKey,
        customName: false
      };
    }
  } catch {}

  return {
    name: item.typeId,
    customName: false
  };
}

function getLoreLine(entry) {
  if (entry.customName) {
    return {
      rawtext: [
        { text: `\u00a77\u00a7o${entry.name}\u00a7r\u00a77` },
        { text: ` x${entry.amount}` }
      ]
    };
  }

  return {
    rawtext: [
      { text: "\u00a77" },
      { translate: entry.name },
      { text: ` x${entry.amount}` }
    ]
  };
}

function appendHiddenStructureKey(lore, structureKey) {
  if (!structureKey) return lore.length > 0 ? lore : undefined;

  const hiddenKey = { text: `${HIDDEN_LORE_COLOR}${structureKey}` };
  const lastLine = lore[lore.length - 1];

  if (!lastLine) return [hiddenKey];
  if (typeof lastLine === "string") {
    lore[lore.length - 1] = { rawtext: [{ text: lastLine }, hiddenKey] };
    return lore;
  }

  if (Array.isArray(lastLine.rawtext)) {
    lastLine.rawtext.push(hiddenKey);
    return lore;
  }

  lore[lore.length - 1] = { rawtext: [lastLine, hiddenKey] };
  return lore;
}

function getInventoryPreviewLore(items = [], structureKey) {
  const entriesByKey = new Map();

  for (const item of items) {
    if (!item) continue;

    const display = getItemDisplayInfo(item);
    const key = `${item.typeId}|${display.customName ? display.name : ""}`;
    const entry = entriesByKey.get(key);
    if (entry) {
      entry.amount += Math.max(1, Number(item.amount) || 1);
      continue;
    }

    entriesByKey.set(key, {
      name: display.name,
      customName: display.customName,
      amount: Math.max(1, Number(item.amount) || 1)
    });
  }

  const entries = [...entriesByKey.values()];
  const lore = entries.slice(0, MAX_LORE_ITEMS).map(getLoreLine);
  const remaining = entries.length - MAX_LORE_ITEMS;

  if (remaining > 0) lore.push({ text: `\u00a77and ${remaining} more...` });
  return appendHiddenStructureKey(lore, structureKey);
}

export function getShulkerStructureKeyFromItem(item) {
  try {
    const key = item?.getDynamicProperty(SHULKER_STRUCTURE_PROPERTY);
    return typeof key === "string" && key.length > 0 ? key : undefined;
  } catch {
    return undefined;
  }
}

export function setShulkerStructureKeyOnItem(item, structureKey, items = []) {
  try {
    if (structureKey) {
      item.setDynamicProperty(SHULKER_STRUCTURE_PROPERTY, structureKey);
      item.setLore(getInventoryPreviewLore(items, structureKey));
    } else {
      item.setDynamicProperty(SHULKER_STRUCTURE_PROPERTY, undefined);
      item.setLore(undefined);
    }
  } catch {}

  return item;
}

export function createShulkerItem(type, options = {}) {
  const definition = getShulkerDefinition(type);
  if (!definition) return undefined;

  try {
    const item = new ItemStack(definition.blockId, 1);
    return setShulkerStructureKeyOnItem(item, options.structureKey, options.items);
  } catch {
    return undefined;
  }
}
