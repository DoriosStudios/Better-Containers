import { ItemStack, world } from "@minecraft/server";
import { formatItemAmount } from "./itemAmountDisplay.js";
import { DRAWER_STORAGE_DEFINITIONS, ItemStorageManager } from "./itemStorageManager.js";

/** Current schema version stored by Drawer item records. */
export const DRAWER_ITEM_DATA_VERSION = 1;

/** World dynamic property containing the last allocated Drawer item ID. */
export const DRAWER_ITEM_COUNTER_PROPERTY = "better_containers:drawer_item_counter";

/** Prefix used by every world dynamic property containing a Drawer item record. */
export const DRAWER_ITEM_DATA_PROPERTY_PREFIX = "better_containers:drawer_item_";

/** Invisible formatting-code marker placed before a Drawer item ID. */
export const DRAWER_ITEM_TOKEN_PREFIX = "\u00a7b\u00a7d\u00a7s";

/** Two resets terminate the invisible Drawer item ID. */
export const DRAWER_ITEM_TOKEN_RESET = "\u00a7r\u00a7r";

const DRAWER_ITEM_AMOUNT_TRANSLATION = "better_containers.drawer.item.amount";
const DRAWER_ITEM_TYPE_TRANSLATION = "better_containers.drawer.item.type";
const DRAWER_ITEM_ID_PATTERN = /^\d+$/;
const MAX_COUNTER_ALLOCATION_ATTEMPTS = 1_000;
const claimedDrawerItemIds = new Set();

/**
 * @typedef {object} DrawerItemSlot
 * @property {number} index Storage index represented by this entry.
 * @property {string} typeId Exact stored item identifier.
 * @property {number} amount Exact stored item amount.
 */

/**
 * @typedef {object} DrawerItemRecord
 * @property {number} version Record schema version.
 * @property {string} blockTypeId Drawer block identifier that owns the record.
 * @property {DrawerItemSlot[]} slots Non-empty storage entries.
 */

/**
 * @typedef {object} DrawerItemClaim
 * @property {"empty"|"invalid"|"busy"|"ready"} status Claim result.
 * @property {number} [id] Referenced Drawer item record ID.
 * @property {DrawerItemRecord} [record] Valid normalized record.
 */

function getRecordPropertyId(id) {
  return `${DRAWER_ITEM_DATA_PROPERTY_PREFIX}${id}`;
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

function getItemLoreText(item) {
  try {
    return (item?.getRawLore?.() ?? []).map(collectRawMessageText).join("\n");
  } catch {}

  try {
    return (item?.getLore?.() ?? []).join("\n");
  } catch {
    return "";
  }
}

function getLocalizedItemMessage(typeId) {
  try {
    return { translate: new ItemStack(typeId, 1).localizationKey };
  } catch {
    return { text: typeId };
  }
}

function encodeDrawerItemId(id) {
  const digits = String(Math.max(0, Math.floor(Number(id) || 0)));
  return `${DRAWER_ITEM_TOKEN_PREFIX}${[...digits].map((digit) => `\u00a7${digit}`).join("")}${DRAWER_ITEM_TOKEN_RESET}`;
}

function parseStoredRecord(value, expectedBlockTypeId) {
  if (typeof value !== "string" || value.length === 0) return undefined;

  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    return undefined;
  }

  if (parsed?.v !== DRAWER_ITEM_DATA_VERSION || parsed?.b !== expectedBlockTypeId || !Array.isArray(parsed?.s)) {
    return undefined;
  }

  const definition = DRAWER_STORAGE_DEFINITIONS[expectedBlockTypeId];
  if (!definition) return undefined;

  const slots = [];
  const usedIndices = new Set();
  const usedTypes = new Set();
  for (const entry of parsed.s) {
    if (!Array.isArray(entry) || entry.length !== 3) return undefined;

    const [index, typeId, amount] = entry;
    if (!Number.isInteger(index) || index < 0 || index >= definition.typeSlots || usedIndices.has(index)) {
      return undefined;
    }
    if (typeof typeId !== "string" || typeId.length === 0 || usedTypes.has(typeId)) return undefined;
    if (!Number.isInteger(amount) || amount <= 0) return undefined;

    const maximumStackSize = ItemStorageManager.getMaximumStackSize(typeId);
    if (!ItemStorageManager.canStoreItem(typeId) || amount > definition.stackCapacity * maximumStackSize) {
      return undefined;
    }

    usedIndices.add(index);
    usedTypes.add(typeId);
    slots.push({ index, typeId, amount });
  }

  slots.sort((a, b) => a.index - b.index);
  return {
    version: DRAWER_ITEM_DATA_VERSION,
    blockTypeId: expectedBlockTypeId,
    slots
  };
}

function serializeRecord(record) {
  return JSON.stringify({
    v: DRAWER_ITEM_DATA_VERSION,
    b: record.blockTypeId,
    s: record.slots.map(({ index, typeId, amount }) => [index, typeId, amount])
  });
}

function allocateDrawerItemId() {
  const storedCounter = world.getDynamicProperty(DRAWER_ITEM_COUNTER_PROPERTY);
  let candidate = typeof storedCounter === "number" && Number.isSafeInteger(storedCounter)
    ? Math.max(0, storedCounter)
    : 0;

  for (let attempt = 0; attempt < MAX_COUNTER_ALLOCATION_ATTEMPTS; attempt++) {
    candidate++;
    if (!Number.isSafeInteger(candidate)) candidate = 1;
    if (world.getDynamicProperty(getRecordPropertyId(candidate)) !== undefined) continue;

    world.setDynamicProperty(DRAWER_ITEM_COUNTER_PROPERTY, candidate);
    return candidate;
  }

  return undefined;
}

/**
 * Captures the exact logical storage state represented by one Drawer entity.
 * Runtime display properties and hopper caches are intentionally excluded.
 *
 * @param {ItemStorageManager} manager Source storage manager.
 * @param {string} blockTypeId Broken Drawer block identifier.
 * @returns {DrawerItemRecord}
 */
export function createDrawerItemRecord(manager, blockTypeId) {
  const slots = [];
  for (let index = 0; index < manager.getTypeSlotCount(); index++) {
    const typeId = manager.getType(index);
    const amount = manager.getAmount(index);
    if (typeId && amount > 0) slots.push({ index, typeId, amount });
  }

  return {
    version: DRAWER_ITEM_DATA_VERSION,
    blockTypeId,
    slots
  };
}

function applyDrawerItemLore(item, id, record) {
  const lore = [];
  for (let entryIndex = 0; entryIndex < record.slots.length; entryIndex++) {
    const slot = record.slots[entryIndex];
    lore.push({
      rawtext: [
        { text: entryIndex === 0 ? encodeDrawerItemId(id) : "\u00a7r" },
        {
          translate: DRAWER_ITEM_TYPE_TRANSLATION,
          with: { rawtext: [getLocalizedItemMessage(slot.typeId)] }
        }
      ]
    });
    lore.push({
      translate: DRAWER_ITEM_AMOUNT_TRANSLATION,
      with: { rawtext: [{ text: formatItemAmount(slot.amount) }] }
    });
  }
  item.setLore(lore);
  return item;
}

/**
 * Creates a localized Drawer block item. Non-empty records receive an
 * invisible reference token and exact data stored in a world dynamic property.
 *
 * @param {DrawerItemRecord} record Logical Drawer contents.
 * @returns {{item: ItemStack, id?: number} | undefined}
 */
export function createDrawerRecordItem(record) {
  let item;
  try {
    item = new ItemStack(record.blockTypeId, 1);
  } catch {
    return undefined;
  }

  if (record.slots.length === 0) return { item };

  const id = allocateDrawerItemId();
  if (id === undefined) return undefined;

  const propertyId = getRecordPropertyId(id);
  try {
    world.setDynamicProperty(propertyId, serializeRecord(record));
    applyDrawerItemLore(item, id, record);
    return { item, id };
  } catch {
    try {
      world.setDynamicProperty(propertyId, undefined);
    } catch {}
    return undefined;
  }
}

/**
 * Recreates an already linked Drawer item without allocating a new record.
 * Used only when a failed placement must return the consumed item.
 *
 * @param {number} id Existing record ID.
 * @param {DrawerItemRecord} record Existing valid record.
 * @returns {ItemStack | undefined}
 */
export function recreateDrawerRecordItem(id, record) {
  try {
    return applyDrawerItemLore(new ItemStack(record.blockTypeId, 1), id, record);
  } catch {
    return undefined;
  }
}

/**
 * Extracts an invisible Drawer record ID from an item's raw lore.
 *
 * @param {ItemStack | undefined} item Candidate Drawer item.
 * @returns {number | undefined}
 */
export function getDrawerItemRecordId(item) {
  const lore = getItemLoreText(item);
  const tokenStart = lore.indexOf(DRAWER_ITEM_TOKEN_PREFIX);
  if (tokenStart < 0) return undefined;

  const encodedStart = tokenStart + DRAWER_ITEM_TOKEN_PREFIX.length;
  const tokenEnd = lore.indexOf(DRAWER_ITEM_TOKEN_RESET, encodedStart);
  if (tokenEnd < 0) return undefined;

  const encodedDigits = lore.slice(encodedStart, tokenEnd);
  const digits = [];
  for (let index = 0; index < encodedDigits.length; index += 2) {
    if (encodedDigits[index] !== "\u00a7") return undefined;
    const digit = encodedDigits[index + 1];
    if (!DRAWER_ITEM_ID_PATTERN.test(digit)) return undefined;
    digits.push(digit);
  }

  if (digits.length === 0) return undefined;
  const id = Number(digits.join(""));
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/**
 * Atomically reserves a valid Drawer item record for one pending placement.
 * JavaScript callbacks are single-threaded, so the in-memory claim prevents a
 * duplicated token from being accepted twice during the same runtime.
 *
 * @param {ItemStack | undefined} item Placed Drawer item.
 * @param {string} expectedBlockTypeId Block identifier being placed.
 * @returns {DrawerItemClaim}
 */
export function claimDrawerItemRecord(item, expectedBlockTypeId) {
  const id = getDrawerItemRecordId(item);
  if (id === undefined) {
    return {
      status: getItemLoreText(item).includes(DRAWER_ITEM_TOKEN_PREFIX) ? "invalid" : "empty"
    };
  }
  if (claimedDrawerItemIds.has(id)) return { status: "busy", id };

  let rawRecord;
  try {
    rawRecord = world.getDynamicProperty(getRecordPropertyId(id));
  } catch {
    return { status: "invalid", id };
  }

  const record = parseStoredRecord(rawRecord, expectedBlockTypeId);
  if (!record) return { status: "invalid", id };

  claimedDrawerItemIds.add(id);
  return { status: "ready", id, record };
}

/** Releases an in-memory placement claim without consuming its world record. */
export function releaseDrawerItemClaim(id) {
  if (Number.isSafeInteger(id)) claimedDrawerItemIds.delete(id);
}

/**
 * Consumes a world-backed Drawer item record after successful restoration.
 *
 * @param {number} id Record ID to remove.
 * @returns {boolean} Whether the record no longer exists.
 */
export function consumeDrawerItemRecord(id) {
  try {
    world.setDynamicProperty(getRecordPropertyId(id), undefined);
    return world.getDynamicProperty(getRecordPropertyId(id)) === undefined;
  } catch {
    return false;
  }
}

/**
 * Restores every validated entry into a fresh Drawer entity. Any unexpected
 * partial write is rolled back with additive scoreboard operations.
 *
 * @param {ItemStorageManager} manager Fresh target storage manager.
 * @param {DrawerItemRecord} record Valid claimed record.
 * @returns {boolean} Whether every entry was restored exactly.
 */
export function restoreDrawerItemRecord(manager, record) {
  const restored = [];
  for (const slot of record.slots) {
    const inserted = manager.insert(slot.typeId, slot.amount, {
      exact: true,
      indices: [slot.index]
    });
    if (inserted === slot.amount) {
      restored.push(slot);
      continue;
    }

    for (const previous of restored.reverse()) {
      manager.extract(previous.index, previous.amount, { exact: true });
    }
    return false;
  }

  manager.syncDisplay();
  return true;
}
