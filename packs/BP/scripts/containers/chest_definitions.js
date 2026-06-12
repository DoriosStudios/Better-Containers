export const CHEST_COMPONENT_ID = "better_containers:chest";
export const DIMENSION_IDS = ["overworld", "nether", "the_end"];

export const CHEST_DEFINITIONS = {
  iron: {
    blockId: "better_containers:iron_chest",
    singleEntityId: "better_containers:iron_chest_entity",
    doubleEntityId: "better_containers:iron_double_chest_entity"
  },
  gold: {
    blockId: "better_containers:gold_chest",
    singleEntityId: "better_containers:gold_chest_entity",
    doubleEntityId: "better_containers:gold_double_chest_entity"
  },
  emerald: {
    blockId: "better_containers:emerald_chest",
    singleEntityId: "better_containers:emerald_chest_entity",
    doubleEntityId: "better_containers:emerald_double_chest_entity"
  },
  diamond: {
    blockId: "better_containers:diamond_chest",
    singleEntityId: "better_containers:diamond_chest_entity",
    doubleEntityId: "better_containers:diamond_double_chest_entity"
  },
  netherite: {
    blockId: "better_containers:netherite_chest",
    singleEntityId: "better_containers:netherite_chest_entity",
    doubleEntityId: "better_containers:netherite_double_chest_entity"
  }
};

export const CHEST_UI_KEYS = {
  iron: { single: "\u00a7i\u00a7s\u00a7c", double: "\u00a7i\u00a7d\u00a7c" },
  gold: { single: "\u00a7g\u00a7s\u00a7c", double: "\u00a7g\u00a7d\u00a7c" },
  emerald: { single: "\u00a7e\u00a7s\u00a7c", double: "\u00a7e\u00a7d\u00a7c" },
  diamond: { single: "\u00a7d\u00a7s\u00a7c", double: "\u00a7d\u00a7d\u00a7c" },
  netherite: { single: "\u00a7n\u00a7s\u00a7c", double: "\u00a7n\u00a7d\u00a7c" }
};

export const CHEST_TYPES = Object.keys(CHEST_DEFINITIONS);
export const CHEST_BLOCK_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].blockId));
export const SINGLE_ENTITY_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].singleEntityId));
export const DOUBLE_ENTITY_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].doubleEntityId));

const BLOCK_ID_TO_TYPE = new Map(CHEST_TYPES.map((type) => [CHEST_DEFINITIONS[type].blockId, type]));
const ENTITY_ID_TO_TYPE = new Map(
  CHEST_TYPES.flatMap((type) => {
    const definition = CHEST_DEFINITIONS[type];
    return [
      [definition.singleEntityId, type],
      [definition.doubleEntityId, type]
    ];
  })
);

export function getChestDefinition(type) {
  return CHEST_DEFINITIONS[type];
}

export function getChestTypeFromBlockId(blockId) {
  return BLOCK_ID_TO_TYPE.get(blockId);
}

export function getChestTypeFromEntityId(entityId) {
  return ENTITY_ID_TO_TYPE.get(entityId);
}

export function getSingleChestNameTag(type) {
  return CHEST_UI_KEYS[type]?.single ?? "";
}

export function getDoubleChestNameTag(type) {
  return CHEST_UI_KEYS[type]?.double ?? "";
}
