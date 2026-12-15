import { ItemStack } from "@minecraft/server";
import {
  SHULKER_STRUCTURE_ID_PREFIX,
  SHULKER_STRUCTURE_TOKEN_PREFIX,
  SHULKER_STRUCTURE_TOKEN_RESET,
  SHULKERS
} from "../config.js";

const MAX_LORE_ITEMS = 5;
const STRUCTURE_INDEX_PATTERN = /^(\d+)$/;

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
      { text: "\u00a7r\u00a77" },
      { translate: entry.name },
      { text: ` x${entry.amount}` }
    ]
  };
}

function getInventoryPreviewLore(items = []) {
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
  /** @type {import("@minecraft/server").RawMessage[]} */
  const lore = entries.slice(0, MAX_LORE_ITEMS).map(getLoreLine);
  const remaining = entries.length - MAX_LORE_ITEMS;

  if (remaining > 0) lore.push({ text: `\u00a7r\u00a77and ${remaining} more...` });
  return lore.length > 0 ? lore : undefined;
}

function appendHiddenStructureToken(lore, structureKey) {
  const token = getShulkerStructureTokenFromKey(structureKey);
  if (!token) return lore?.length > 0 ? lore : undefined;

  const lines = lore?.length > 0 ? lore : [];
  const lastLine = lines[lines.length - 1];
  const hiddenToken = { text: token };

  if (!lastLine) return [hiddenToken];
  if (Array.isArray(lastLine.rawtext)) {
    lastLine.rawtext.push(hiddenToken);
    return lines;
  }

  lines[lines.length - 1] = { rawtext: [lastLine, hiddenToken] };
  return lines;
}

export function getShulkerStructureKeyFromIndex(index) {
  const normalizedIndex = Math.max(0, Math.floor(Number(index) || 0));
  return `${SHULKER_STRUCTURE_ID_PREFIX}${normalizedIndex}`;
}

function getShulkerStructureIndexFromKey(structureKey) {
  if (typeof structureKey !== "string" || !structureKey.startsWith(SHULKER_STRUCTURE_ID_PREFIX)) return undefined;

  const index = structureKey.slice(SHULKER_STRUCTURE_ID_PREFIX.length);
  return STRUCTURE_INDEX_PATTERN.test(index) ? Number(index) : undefined;
}

function getShulkerStructureTokenFromIndex(index) {
  const digits = String(Math.max(0, Math.floor(Number(index) || 0)));
  return `${SHULKER_STRUCTURE_TOKEN_PREFIX}${[...digits].map((digit) => `\u00a7${digit}`).join("")}${SHULKER_STRUCTURE_TOKEN_RESET}`;
}

function getShulkerStructureIndexFromToken(token) {
  if (typeof token !== "string") return undefined;

  const tokenStart = token.lastIndexOf(SHULKER_STRUCTURE_TOKEN_PREFIX);
  if (tokenStart < 0) return undefined;

  const resetIndex = token.indexOf(SHULKER_STRUCTURE_TOKEN_RESET, tokenStart + SHULKER_STRUCTURE_TOKEN_PREFIX.length);
  const tokenEnd = resetIndex >= 0 ? resetIndex : token.length;
  const encodedDigits = token.slice(tokenStart + SHULKER_STRUCTURE_TOKEN_PREFIX.length, tokenEnd);
  const digits = [];

  for (let i = 0; i < encodedDigits.length; i += 2) {
    if (encodedDigits[i] !== "\u00a7") return undefined;
    const digit = encodedDigits[i + 1];
    if (!/^\d$/.test(digit)) return undefined;
    digits.push(digit);
  }

  return digits.length > 0 ? Number(digits.join("")) : undefined;
}

function getShulkerStructureTokenFromKey(structureKey) {
  const index = getShulkerStructureIndexFromKey(structureKey);
  return index === undefined ? undefined : getShulkerStructureTokenFromIndex(index);
}

function getShulkerStructureKeyFromToken(token) {
  const index = getShulkerStructureIndexFromToken(token);
  return index === undefined ? undefined : getShulkerStructureKeyFromIndex(index);
}

function collectRawMessageText(message) {
  if (!message) return "";
  if (typeof message === "string") return message;
  if (Array.isArray(message)) return message.map(collectRawMessageText).join("");

  let text = typeof message.text === "string" ? message.text : "";
  if (Array.isArray(message.rawtext)) text += message.rawtext.map(collectRawMessageText).join("");
  if (message.with && typeof message.with !== "string") text += collectRawMessageText(message.with);
  return text;
}

function getLastLoreLineText(item) {
  try {
    const rawLore = item?.getRawLore?.() ?? [];
    if (rawLore.length > 0) return collectRawMessageText(rawLore[rawLore.length - 1]);
  } catch {}

  try {
    const lore = item?.getLore?.() ?? [];
    if (lore.length > 0) return lore[lore.length - 1];
  } catch {}

  return undefined;
}

export function getShulkerStructureKeyFromItem(item) {
  return getShulkerStructureKeyFromToken(getLastLoreLineText(item));
}

export function setShulkerStructureKeyOnItem(item, structureKey, items = []) {
  try {
    if (structureKey) {
      item.setLore(appendHiddenStructureToken(getInventoryPreviewLore(items), structureKey));
    } else {
      item.setLore(undefined);
    }
  } catch {}

  return item;
}

export function createShulkerItem(type, options = {}) {
  const definition = SHULKERS[type];
  if (!definition) return undefined;

  try {
    const item = new ItemStack(definition.blockId, 1);
    return setShulkerStructureKeyOnItem(item, options.structureKey, options.items);
  } catch {
    return undefined;
  }
}
