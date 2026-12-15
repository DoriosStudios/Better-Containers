// Keep the material codes stable. Both UI subpacks use them in the entity name.
export const MATERIALS = { iron: "i", gold: "g", emerald: "e", diamond: "d", netherite: "n" };

export const CHEST = {
  kind: "chest", uiCode: "c", offset: 0.25,
  openSound: "random.chestopen", closeSound: "random.chestclosed"
};
export const BARREL = {
  kind: "barrel", uiCode: "b", offset: 0.24375,
  openSound: "block.barrel.open", closeSound: "block.barrel.close"
};
export const SHULKER = {
  kind: "shulker", uiCode: "h", offset: 0.25,
  openSound: "mob.shulker.open", closeSound: "mob.shulker.close"
};

export function definition(family, material) {
  const { kind, uiCode } = family;
  const blockId = `better_containers:${material}_${kind}`;
  const code = MATERIALS[material];
  return {
    ...family,
    material,
    blockId,
    entityId: blockId + "_entity",
    title: `\u00a7${code}\u00a7s\u00a7${uiCode}`,
    doubleEntityId: kind === "chest" ? `better_containers:${material}_double_chest_entity` : undefined,
    doubleTitle: kind === "chest" ? `\u00a7${code}\u00a7d\u00a7c` : undefined
  };
}

export const SHULKERS = Object.fromEntries(
  Object.keys(MATERIALS).map(material => [material, definition(SHULKER, material)])
);
export const SHULKER_BLOCK_IDS = new Set(Object.values(SHULKERS).map(entry => entry.blockId));
export const SHULKER_ENTITY_IDS = new Set(Object.values(SHULKERS).map(entry => entry.entityId));

export const SHULKER_STRUCTURE_COUNTER_PROPERTY = "better_containers:shulker_structure_counter";
export const SHULKER_STRUCTURE_ID_PREFIX = "better_containers:shulker_";
export const SHULKER_STRUCTURE_TOKEN_PREFIX = "\u00a7b\u00a7c\u00a7s";
export const SHULKER_STRUCTURE_TOKEN_RESET = "\u00a7r";
