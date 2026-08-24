export const SHULKER_COMPONENT_ID = "better_containers:shulker";
export const SHULKER_STRUCTURE_COUNTER_PROPERTY = "better_containers:shulker_structure_counter";
export const SHULKER_STRUCTURE_ID_PREFIX = "better_containers:shulker_";
export const SHULKER_STRUCTURE_TOKEN_PREFIX = "\u00a7b\u00a7c\u00a7s";
export const SHULKER_STRUCTURE_TOKEN_RESET = "\u00a7r";
export const DIMENSION_IDS = ["overworld", "nether", "the_end"];

export const SHULKER_DEFINITIONS = {
  iron: {
    blockId: "better_containers:iron_shulker",
    entityId: "better_containers:iron_shulker_entity"
  },
  gold: {
    blockId: "better_containers:gold_shulker",
    entityId: "better_containers:gold_shulker_entity"
  },
  emerald: {
    blockId: "better_containers:emerald_shulker",
    entityId: "better_containers:emerald_shulker_entity"
  },
  diamond: {
    blockId: "better_containers:diamond_shulker",
    entityId: "better_containers:diamond_shulker_entity"
  },
  netherite: {
    blockId: "better_containers:netherite_shulker",
    entityId: "better_containers:netherite_shulker_entity"
  }
};

export const SHULKER_UI_KEYS = {
  iron: "\u00a7i\u00a7s\u00a7h",
  gold: "\u00a7g\u00a7s\u00a7h",
  emerald: "\u00a7e\u00a7s\u00a7h",
  diamond: "\u00a7d\u00a7s\u00a7h",
  netherite: "\u00a7n\u00a7s\u00a7h"
};

export const SHULKER_TYPES = Object.keys(SHULKER_DEFINITIONS);
export const SHULKER_BLOCK_IDS = new Set(SHULKER_TYPES.map((type) => SHULKER_DEFINITIONS[type].blockId));
export const SHULKER_ENTITY_IDS = new Set(SHULKER_TYPES.map((type) => SHULKER_DEFINITIONS[type].entityId));

const BLOCK_ID_TO_TYPE = new Map(SHULKER_TYPES.map((type) => [SHULKER_DEFINITIONS[type].blockId, type]));
const ENTITY_ID_TO_TYPE = new Map(SHULKER_TYPES.map((type) => [SHULKER_DEFINITIONS[type].entityId, type]));

export function getShulkerDefinition(type) {
  return SHULKER_DEFINITIONS[type];
}

export function getShulkerTypeFromBlockId(blockId) {
  return BLOCK_ID_TO_TYPE.get(blockId);
}

export function getShulkerTypeFromEntityId(entityId) {
  return ENTITY_ID_TO_TYPE.get(entityId);
}

export function getShulkerNameTag(type) {
  return SHULKER_UI_KEYS[type] ?? "";
}
