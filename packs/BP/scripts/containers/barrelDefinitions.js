export const BARREL_COMPONENT_ID = "better_containers:barrel";
export const DIMENSION_IDS = ["overworld", "nether", "the_end"];

export const BARREL_DEFINITIONS = {
  iron: {
    blockId: "better_containers:iron_barrel",
    entityId: "better_containers:iron_barrel_entity"
  },
  gold: {
    blockId: "better_containers:gold_barrel",
    entityId: "better_containers:gold_barrel_entity"
  },
  emerald: {
    blockId: "better_containers:emerald_barrel",
    entityId: "better_containers:emerald_barrel_entity"
  },
  diamond: {
    blockId: "better_containers:diamond_barrel",
    entityId: "better_containers:diamond_barrel_entity"
  },
  netherite: {
    blockId: "better_containers:netherite_barrel",
    entityId: "better_containers:netherite_barrel_entity"
  }
};

export const BARREL_UI_KEYS = {
  iron: "\u00a7i\u00a7s\u00a7b",
  gold: "\u00a7g\u00a7s\u00a7b",
  emerald: "\u00a7e\u00a7s\u00a7b",
  diamond: "\u00a7d\u00a7s\u00a7b",
  netherite: "\u00a7n\u00a7s\u00a7b"
};

export const BARREL_TYPES = Object.keys(BARREL_DEFINITIONS);
export const BARREL_BLOCK_IDS = new Set(BARREL_TYPES.map((type) => BARREL_DEFINITIONS[type].blockId));
export const BARREL_ENTITY_IDS = new Set(BARREL_TYPES.map((type) => BARREL_DEFINITIONS[type].entityId));

const BLOCK_ID_TO_TYPE = new Map(BARREL_TYPES.map((type) => [BARREL_DEFINITIONS[type].blockId, type]));
const ENTITY_ID_TO_TYPE = new Map(BARREL_TYPES.map((type) => [BARREL_DEFINITIONS[type].entityId, type]));

export function getBarrelDefinition(type) {
  return BARREL_DEFINITIONS[type];
}

export function getBarrelTypeFromBlockId(blockId) {
  return BLOCK_ID_TO_TYPE.get(blockId);
}

export function getBarrelTypeFromEntityId(entityId) {
  return ENTITY_ID_TO_TYPE.get(entityId);
}

export function getBarrelNameTag(type) {
  return BARREL_UI_KEYS[type] ?? "";
}
