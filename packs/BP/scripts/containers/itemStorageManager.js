import { ItemStack, world } from "@minecraft/server";
import {
  ITEM_DISPLAY_PROFILE_PROPERTY,
  resolveItemDisplayProfile
} from "./itemDisplayProfiles.js";
import {
  encodeItemAmountDisplay,
  ITEM_AMOUNT_DISPLAY_PROPERTIES
} from "./itemAmountDisplay.js";

/** @typedef {import("@minecraft/server").Block} Block */
/** @typedef {import("@minecraft/server").Entity} Entity */
/** @typedef {import("@minecraft/server").ScoreboardObjective} ScoreboardObjective */

/**
 * Options used when creating an item storage manager.
 *
 * @typedef {object} ItemStorageManagerOptions
 * @property {boolean} [syncDisplay=true] Rebuild the entity's visual cache immediately.
 * @property {string} [blockTypeId] Block identifier override used after a block has been broken.
 */

/**
 * Describes the digital item storage supplied by one block type.
 *
 * `stackCapacity` is the number of stacks accepted by each type index. The
 * actual item capacity is calculated from the stored item's maximum stack
 * size, so a 16-stack drawer stores 1,024 items that stack to 64 or 256 items
 * that stack to 16.
 *
 * @typedef {object} ItemStorageDefinition
 * @property {number} typeSlots Number of distinct item types supported.
 * @property {number} stackCapacity Number of item stacks supported per type.
 */

/**
 * Options accepted by {@link ItemStorageManager.insert}.
 *
 * @typedef {object} ItemInsertOptions
 * @property {boolean} [exact=false] Require the entire amount to fit.
 * @property {ReadonlyArray<number>} [indices] Restrict insertion to these type indices.
 */

/**
 * Options accepted by {@link ItemStorageManager.extract}.
 *
 * @typedef {object} ItemExtractOptions
 * @property {boolean} [exact=false] Require the entire requested amount to be available.
 */

/**
 * Result returned by {@link ItemStorageManager.extract}.
 *
 * @typedef {object} ExtractedItems
 * @property {number} index Source type index.
 * @property {string} typeId Identifier of the extracted item.
 * @property {number} amount Amount removed from storage.
 */

/** Prefix used by every indexed item type tag. */
export const ITEM_TYPE_TAG_PREFIX = "bc:item_";

/** Prefix used by every indexed item amount objective. */
export const ITEM_AMOUNT_OBJECTIVE_PREFIX = "bc_item_";

/**
 * Storage configuration for every current Drawer block.
 *
 * Capacity values are measured in stacks per supported item type. Future
 * two-type and four-type Drawers can be added by increasing `typeSlots`
 * without changing the persisted tag or scoreboard formats.
 *
 * @type {Readonly<Record<string, Readonly<ItemStorageDefinition>>>}
 */
export const DRAWER_STORAGE_DEFINITIONS = Object.freeze({
  "better_containers:drawer": Object.freeze({ typeSlots: 1, stackCapacity: 16 }),
  "better_containers:copper_drawer": Object.freeze({ typeSlots: 1, stackCapacity: 32 }),
  "better_containers:iron_drawer": Object.freeze({ typeSlots: 1, stackCapacity: 64 }),
  "better_containers:gold_drawer": Object.freeze({ typeSlots: 1, stackCapacity: 256 }),
  "better_containers:emerald_drawer": Object.freeze({ typeSlots: 1, stackCapacity: 1024 }),
  "better_containers:diamond_drawer": Object.freeze({ typeSlots: 1, stackCapacity: 4096 }),
  "better_containers:netherite_drawer": Object.freeze({ typeSlots: 1, stackCapacity: 16384 })
});

/** @type {Map<number, ScoreboardObjective>} */
const amountObjectives = new Map();

/** @type {Map<string, number>} */
const maximumStackSizes = new Map();

/**
 * Returns the persistent type-tag prefix for one storage index.
 *
 * A complete tag has the form `bc:item_0:minecraft:cobblestone`. The item ID
 * is read by slicing this prefix instead of splitting on `:`, because item IDs
 * contain their own namespace separator.
 *
 * @param {number} index Storage type index.
 * @returns {string}
 */
function getTypeTagPrefix(index) {
  return `${ITEM_TYPE_TAG_PREFIX}${index}:`;
}

/**
 * Returns the shared scoreboard objective ID for one storage index.
 *
 * @param {number} index Storage type index.
 * @returns {string}
 */
function getAmountObjectiveId(index) {
  return `${ITEM_AMOUNT_OBJECTIVE_PREFIX}${index}`;
}

/**
 * Creates or retrieves the amount objective for one storage index.
 *
 * @param {number} index Storage type index.
 * @returns {ScoreboardObjective}
 */
function getAmountObjective(index) {
  const cached = amountObjectives.get(index);
  if (cached?.isValid) return cached;

  const id = getAmountObjectiveId(index);
  const objective = world.scoreboard.getObjective(id)
    ?? world.scoreboard.addObjective(id, `Item Storage ${index}`);
  amountObjectives.set(index, objective);
  return objective;
}

/**
 * Normalizes an item amount to a non-negative integer.
 *
 * @param {number} amount Candidate item amount.
 * @returns {number}
 */
function normalizeAmount(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Manages scoreboard-backed digital item storage for one block entity.
 *
 * Each supported item type uses exactly two persistent values on the entity:
 *
 * - `bc:item_<index>:<typeId>` stores the item identifier as an entity tag.
 * - `bc_item_<index>` stores the item amount as an entity scoreboard score.
 *
 * Tier, capacity, and supported type count are derived from the associated
 * block. The manager does not use dynamic properties or an accessible entity
 * inventory, allowing other behavior packs to read the same public state.
 *
 * All mutating operations are synchronous and return the amount that was
 * actually changed. Callers should keep source or destination inventory
 * changes in the same synchronous callback to make the complete transaction
 * atomic from the perspective of other scripts.
 */
export class ItemStorageManager {
  /**
   * Creates a manager for a supported storage block and its backing entity.
   *
   * @param {Block} block Block that supplies storage configuration.
   * @param {Entity} entity Entity whose tags and scoreboard identity hold the data.
   * @param {ItemStorageManagerOptions} [options] Manager initialization behavior.
   * @throws {TypeError} When a block or entity was not supplied.
   * @throws {RangeError} When the block does not have a storage definition.
   */
  constructor(block, entity, options = {}) {
    if (!block || !entity) {
      throw new TypeError("ItemStorageManager requires a block and an entity");
    }

    const blockTypeId = options.blockTypeId ?? block.typeId;
    const definition = ItemStorageManager.getDefinition(blockTypeId);
    if (!definition) {
      throw new RangeError(`Unsupported item storage block: ${blockTypeId}`);
    }

    this.block = block;
    this.blockTypeId = blockTypeId;
    this.entity = entity;
    this.definition = definition;

    ItemStorageManager.initializeObjectives(definition.typeSlots);
    if (options.syncDisplay !== false) this.syncDisplay();
  }

  /**
   * Ensures that amount objectives exist for every index below `typeSlots`.
   *
   * This should be called during pack initialization for the largest supported
   * type count. The constructor also calls it for its own block definition so
   * storage remains usable when a future block introduces more indices.
   *
   * @param {number} [typeSlots=1] Number of indexed objectives to initialize.
   * @returns {void}
   */
  static initializeObjectives(typeSlots = 1) {
    const count = Math.max(0, Math.floor(Number(typeSlots) || 0));
    for (let index = 0; index < count; index++) getAmountObjective(index);
  }

  /**
   * Returns the immutable storage definition for a block identifier.
   *
   * @param {string} blockTypeId Block type identifier.
   * @returns {Readonly<ItemStorageDefinition> | undefined}
   */
  static getDefinition(blockTypeId) {
    return DRAWER_STORAGE_DEFINITIONS[blockTypeId];
  }

  /**
   * Returns whether a block identifier is supported by this manager.
   *
   * @param {string} blockTypeId Block type identifier.
   * @returns {boolean}
   */
  static supports(blockTypeId) {
    return Boolean(ItemStorageManager.getDefinition(blockTypeId));
  }

  /**
   * Returns an item's maximum native stack size.
   *
   * Results are cached by type ID because maximum stack size is part of the
   * item type definition and does not vary between individual stacks.
   * Invalid or unavailable item identifiers return zero without changing any
   * stored data.
   *
   * @param {string} typeId Item type identifier.
   * @returns {number}
   */
  static getMaximumStackSize(typeId) {
    if (typeof typeId !== "string" || typeId.length === 0) return 0;

    const cached = maximumStackSizes.get(typeId);
    if (cached !== undefined) return cached;

    try {
      const maximum = Math.max(1, Math.floor(new ItemStack(typeId, 1).maxAmount));
      maximumStackSizes.set(typeId, maximum);
      return maximum;
    } catch {
      return 0;
    }
  }

  /**
   * Returns whether an item type is accepted by digital storage.
   *
   * Items with a maximum stack size of one are rejected. Bucket items are the
   * only exception, including namespaced buckets supplied by other add-ons.
   *
   * @param {string} typeId Item type identifier.
   * @returns {boolean}
   */
  static canStoreItem(typeId) {
    const maximumStackSize = ItemStorageManager.getMaximumStackSize(typeId);
    if (maximumStackSize <= 0) return false;
    if (maximumStackSize > 1) return true;

    const separator = typeId.indexOf(":");
    const path = separator >= 0 ? typeId.slice(separator + 1) : typeId;
    return path.includes("bucket");
  }

  /**
   * Returns whether an item stack contains lore that digital storage cannot
   * preserve.
   *
   * @param {ItemStack} itemStack Item stack to inspect.
   * @returns {boolean}
   */
  static hasLore(itemStack) {
    if (!itemStack) return false;

    try {
      return itemStack.getLore().length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Number of distinct item types supported by this block.
   *
   * @returns {number}
   */
  getTypeSlotCount() {
    return this.definition.typeSlots;
  }

  /**
   * Number of item stacks accepted by each type index.
   *
   * @returns {number}
   */
  getStackCapacity() {
    return this.definition.stackCapacity;
  }

  /**
   * Returns the item type stored at an index.
   *
   * An absent type tag represents an empty index.
   *
   * @param {number} index Storage type index.
   * @returns {string | undefined}
   */
  getType(index) {
    this.assertIndex(index);
    const prefix = getTypeTagPrefix(index);

    try {
      const tag = this.entity.getTags().find((candidate) => candidate.startsWith(prefix));
      if (!tag) return undefined;
      const typeId = tag.slice(prefix.length);
      return typeId.length > 0 ? typeId : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Replaces the item type stored at an index.
   *
   * Passing `undefined` removes every type tag for the index. This operation
   * does not alter the amount score; callers that clear a populated index
   * should use {@link ItemStorageManager.clear} instead.
   *
   * @param {number} index Storage type index.
   * @param {string | undefined} typeId New item type, or undefined to unset it.
   * @returns {boolean} Whether the requested tag state was applied.
   */
  setType(index, typeId) {
    this.assertIndex(index);
    if (typeId !== undefined && (typeof typeId !== "string" || typeId.length === 0)) return false;

    const prefix = getTypeTagPrefix(index);
    try {
      for (const tag of this.entity.getTags()) {
        if (tag.startsWith(prefix)) this.entity.removeTag(tag);
      }
      if (typeId !== undefined) this.entity.addTag(`${prefix}${typeId}`);
      if (index === 0) this.syncDisplayedItem();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Synchronizes the entity's private display slot with the primary stored type.
   *
   * The display slot is not storage and its item is never included in the
   * amount score. It only allows the client entity to render the primary item
   * through its rightitem attachable bone, following the same mechanism used
   * by an item pedestal. The synchronized display-mode entity property selects
   * a dedicated transform for flat items, blocks, or tools without becoming
   * part of the persistent storage format. Future multi-type Drawer models can
   * extend this method with additional dedicated display entities or bones.
   *
   * @returns {boolean} Whether the display was updated successfully.
   */
  syncDisplayedItem() {
    const typeId = this.getType(0);
    const displayProfile = resolveItemDisplayProfile(typeId);
    const inventory = this.entity.getComponent("minecraft:inventory")?.container
      ?? this.entity.getComponent("inventory")?.container;

    try {
      this.entity.setProperty(ITEM_DISPLAY_PROFILE_PROPERTY, displayProfile);
    } catch {}

    try {
      inventory?.setItem(0, typeId ? new ItemStack(typeId, 1) : undefined);
    } catch {
      return false;
    }

    try {
      const itemId = typeId ?? "minecraft:air";
      this.entity.runCommand("replaceitem entity @s slot.weapon.mainhand 0 " + itemId + " 1");
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Synchronizes the primary amount with the entity's six visual properties.
   *
   * The scoreboard remains the persistent source of truth. These properties
   * are only a client-synchronized render cache and may safely be rebuilt at
   * any time. Future multi-type Drawer entities can provide an independent
   * property group for each additional storage index.
   *
   * @param {number} [amount=this.getAmount(0)] Amount to render. Mutations pass
   * the value returned by scoreboard `addScore` so the display does not wait
   * for a later scoreboard read.
   * @returns {boolean} Whether every display property was updated.
   */
  syncDisplayedAmount(amount = this.getAmount(0)) {
    const values = encodeItemAmountDisplay(Math.max(0, Math.floor(amount)));

    try {
      for (let index = 0; index < ITEM_AMOUNT_DISPLAY_PROPERTIES.length; index++) {
        this.entity.setProperty(ITEM_AMOUNT_DISPLAY_PROPERTIES[index], values[index]);
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Rebuilds every visual cache from the primary public storage values.
   *
   * Add-ons that modify the public tag or scoreboard directly can request a
   * refresh by constructing the manager and calling this method.
   *
   * @returns {boolean} Whether both visual caches were synchronized.
   */
  syncDisplay() {
    const itemSynchronized = this.syncDisplayedItem();
    const amountSynchronized = this.syncDisplayedAmount();
    return itemSynchronized && amountSynchronized;
  }

  /**
   * Returns the stored amount at an index.
   *
   * Missing, negative, or invalid scores are exposed as zero.
   *
   * @param {number} index Storage type index.
   * @returns {number}
   */
  getAmount(index) {
    this.assertIndex(index);
    try {
      const amount = getAmountObjective(index).getScore(this.entity) ?? 0;
      return Math.max(0, Math.floor(amount));
    } catch {
      return 0;
    }
  }

  /**
   * Returns the item capacity for a type at one index.
   *
   * Capacity equals the block's stack capacity multiplied by the item's native
   * maximum stack size. An empty index therefore needs a candidate `typeId` to
   * calculate how many individual items it could accept.
   *
   * @param {number} index Storage type index.
   * @param {string} [typeId=this.getType(index)] Candidate or stored item type.
   * @returns {number}
   */
  getCapacity(index, typeId = this.getType(index)) {
    this.assertIndex(index);
    const maximumStackSize = ItemStorageManager.getMaximumStackSize(typeId);
    return this.definition.stackCapacity * maximumStackSize;
  }

  /**
   * Returns the remaining capacity for a candidate item at one index.
   *
   * A populated index reports zero free space for a different item type.
   *
   * @param {number} index Storage type index.
   * @param {string} [typeId=this.getType(index)] Candidate item type.
   * @returns {number}
   */
  getFreeSpace(index, typeId = this.getType(index)) {
    this.assertIndex(index);
    if (!typeId) return 0;

    const currentType = this.getType(index);
    if (currentType && currentType !== typeId) return 0;
    return Math.max(0, this.getCapacity(index, typeId) - this.getAmount(index));
  }

  /**
   * Returns whether an index has reached its capacity.
   *
   * Empty indices are not considered full.
   *
   * @param {number} index Storage type index.
   * @returns {boolean}
   */
  isFull(index) {
    this.assertIndex(index);
    const typeId = this.getType(index);
    return Boolean(typeId) && this.getFreeSpace(index, typeId) === 0;
  }

  /**
   * Finds the existing index for an item type, or the first empty index.
   *
   * Existing types always win, even when their index is full. This invariant
   * prevents a multi-type storage block from assigning the same item type to
   * more than one index.
   *
   * @param {string} typeId Item type to locate.
   * @param {ReadonlyArray<number>} [indices] Optional set of indices available to the caller.
   * @returns {number | undefined}
   */
  findType(typeId, indices) {
    if (typeof typeId !== "string" || typeId.length === 0) return undefined;
    const allowed = this.normalizeIndices(indices);
    let emptyIndex;

    for (const index of allowed) {
      const currentType = this.getType(index);
      if (currentType === typeId) return index;
      if (currentType === undefined && emptyIndex === undefined) emptyIndex = index;
    }

    // Do not duplicate a type that already exists outside the allowed indices.
    if (indices !== undefined) {
      for (let index = 0; index < this.getTypeSlotCount(); index++) {
        if (!allowed.includes(index) && this.getType(index) === typeId) return undefined;
      }
    }

    return emptyIndex;
  }

  /**
   * Inserts an item amount into a matching or empty type index.
   *
   * The method accepts partial insertion by default and returns the number of
   * items actually stored. It never assigns the same type to multiple indices.
   *
   * @param {string} typeId Item type identifier.
   * @param {number} amount Requested item amount.
   * @param {ItemInsertOptions} [options] Insertion behavior.
   * @returns {number} Amount actually inserted.
   */
  insert(typeId, amount, options = {}) {
    const requested = normalizeAmount(amount);
    if (requested <= 0) return 0;

    const index = this.findType(typeId, options.indices);
    if (index === undefined) return 0;

    const wasEmpty = this.getType(index) === undefined;
    if (wasEmpty && !ItemStorageManager.canStoreItem(typeId)) return 0;

    const freeSpace = this.getFreeSpace(index, typeId);
    if (freeSpace <= 0 || (options.exact && freeSpace < requested)) return 0;

    const inserted = Math.min(requested, freeSpace);
    if (wasEmpty && !this.setType(index, typeId)) return 0;

    try {
      const objective = getAmountObjective(index);
      const updatedAmount = objective.addScore(this.entity, inserted);
      const capacity = this.getCapacity(index, typeId);

      if (updatedAmount > capacity) {
        const restoredAmount = objective.addScore(this.entity, -inserted);
        if (wasEmpty && restoredAmount <= 0) this.setType(index, undefined);
        if (index === 0) this.syncDisplayedAmount(restoredAmount);
        return 0;
      }

      if (index === 0) this.syncDisplayedAmount(updatedAmount);
      return inserted;
    } catch {
      if (wasEmpty) this.setType(index, undefined);
      return 0;
    }
  }

  /**
   * Removes items from one type index.
   *
   * Partial extraction is allowed by default. The type tag is removed when the
   * remaining amount reaches zero, making the index available for another type.
   *
   * @param {number} index Storage type index.
   * @param {number} amount Requested item amount.
   * @param {ItemExtractOptions} [options] Extraction behavior.
   * @returns {ExtractedItems | undefined} Details of the amount actually removed.
   */
  extract(index, amount, options = {}) {
    this.assertIndex(index);
    const requested = normalizeAmount(amount);
    const typeId = this.getType(index);
    const current = this.getAmount(index);
    if (!typeId || requested <= 0 || current <= 0) return undefined;
    if (options.exact && current < requested) return undefined;

    const extracted = Math.min(requested, current);
    try {
      const objective = getAmountObjective(index);
      const remaining = objective.addScore(this.entity, -extracted);

      if (remaining < 0) {
        const restoredAmount = objective.addScore(this.entity, extracted);
        if (index === 0) this.syncDisplayedAmount(restoredAmount);
        return undefined;
      }

      if (remaining === 0) this.setType(index, undefined);
      if (index === 0) this.syncDisplayedAmount(remaining);
      return { index, typeId, amount: extracted };
    } catch {
      return undefined;
    }
  }

  /**
   * Transfers items from one index into another storage manager.
   *
   * The target is filled first and the exact accepted amount is then removed
   * from the source. Both changes happen synchronously. A manager cannot
   * transfer to itself through this method.
   *
   * @param {ItemStorageManager} target Target storage manager.
   * @param {number} sourceIndex Source type index.
   * @param {number} amount Maximum amount to transfer.
   * @param {ItemInsertOptions} [options] Target insertion options and indices.
   * @returns {number} Amount transferred.
   */
  transferTo(target, sourceIndex, amount, options = {}) {
    this.assertIndex(sourceIndex);
    if (!(target instanceof ItemStorageManager) || target === this) return 0;

    const requested = normalizeAmount(amount);
    const typeId = this.getType(sourceIndex);
    const available = this.getAmount(sourceIndex);
    if (!typeId || requested <= 0 || available <= 0) return 0;

    const transferable = Math.min(requested, available);
    const inserted = target.insert(typeId, transferable, options);
    if (inserted <= 0) return 0;

    const extracted = this.extract(sourceIndex, inserted, { exact: true });
    if (extracted) return extracted.amount;

    // Roll back the target if the source could not commit unexpectedly.
    const targetIndex = target.findExistingType(typeId, options.indices);
    if (targetIndex !== undefined) target.extract(targetIndex, inserted, { exact: true });
    return 0;
  }

  /**
   * Clears one storage index and releases its assigned item type.
   *
   * This is a destructive low-level operation. Callers are responsible for
   * moving or dropping the represented items before invoking it.
   *
   * @param {number} index Storage type index.
   * @returns {void}
   */
  clear(index) {
    this.assertIndex(index);
    getAmountObjective(index).setScore(this.entity, 0);
    this.setType(index, undefined);
    if (index === 0) this.syncDisplayedAmount();
  }

  /**
   * Repairs harmless empty-state inconsistencies without inventing item data.
   *
   * Type tags whose amount is zero are removed. Positive amounts without a
   * type tag are left untouched because their missing item identity cannot be
   * recovered safely.
   *
   * @returns {ReadonlyArray<number>} Indices with an amount but no recoverable type.
   */
  normalize() {
    const orphanedIndices = [];
    for (let index = 0; index < this.getTypeSlotCount(); index++) {
      const typeId = this.getType(index);
      const amount = this.getAmount(index);
      if (amount === 0 && typeId !== undefined) this.setType(index, undefined);
      if (amount > 0 && typeId === undefined) orphanedIndices.push(index);
    }
    return orphanedIndices;
  }

  /**
   * Finds an already assigned item type without considering empty indices.
   *
   * @param {string} typeId Item type identifier.
   * @param {ReadonlyArray<number>} [indices] Optional indices to inspect.
   * @returns {number | undefined}
   */
  findExistingType(typeId, indices) {
    for (const index of this.normalizeIndices(indices)) {
      if (this.getType(index) === typeId) return index;
    }
    return undefined;
  }

  /**
   * Validates and de-duplicates an optional index collection.
   *
   * @param {ReadonlyArray<number>} [indices] Candidate indices.
   * @returns {number[]}
   */
  normalizeIndices(indices) {
    if (indices === undefined) {
      return Array.from({ length: this.getTypeSlotCount() }, (_, index) => index);
    }

    const normalized = [];
    const seen = new Set();
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 0 || index >= this.getTypeSlotCount() || seen.has(index)) continue;
      seen.add(index);
      normalized.push(index);
    }
    return normalized;
  }

  /**
   * Throws when an index is outside this block's supported type range.
   *
   * @param {number} index Storage type index.
   * @returns {void}
   */
  assertIndex(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.getTypeSlotCount()) {
      throw new RangeError(`Invalid item storage index: ${index}`);
    }
  }
}
