import { BlockPermutation } from "@minecraft/server";

/** Entity property synchronized to clients to select the display animation. */
export const ITEM_DISPLAY_PROFILE_PROPERTY = "better_containers:display_mode";

/**
 * Supported visual profiles for an item shown on a storage block.
 *
 * @type {Readonly<{ HIDDEN: "hidden", ITEM: "item", BLOCK: "block" }>}
 */
export const ITEM_DISPLAY_PROFILES = Object.freeze({
  HIDDEN: "hidden",
  ITEM: "item",
  BLOCK: "block"
});

const itemProfileIds = new Set([
  "allium",
  "amethyst_cluster",
  "azure_bluet",
  "bamboo",
  "bamboo_sapling",
  "bell",
  "beetroot",
  "big_dripleaf",
  "blue_orchid",
  "brewing_stand",
  "brown_mushroom",
  "cactus_flower",
  "cake",
  "campfire",
  "candle",
  "cauldron",
  "chain",
  "chorus_flower",
  "chorus_plant",
  "cobweb",
  "comparator",
  "cornflower",
  "crimson_fungus",
  "crimson_roots",
  "dandelion",
  "deadbush",
  "fern",
  "firefly_bush",
  "flower_pot",
  "frame",
  "frog_spawn",
  "glow_frame",
  "glow_item_frame",
  "glow_lichen",
  "hanging_roots",
  "hopper",
  "iron_bars",
  "item_frame",
  "kelp",
  "ladder",
  "large_fern",
  "leaf_litter",
  "lever",
  "lilac",
  "lily_of_the_valley",
  "mangrove_propagule",
  "nether_sprouts",
  "nether_wart",
  "orange_tulip",
  "oxeye_daisy",
  "painting",
  "peony",
  "pink_petals",
  "pink_tulip",
  "pitcher_plant",
  "pointed_dripstone",
  "poppy",
  "rail",
  "repeater",
  "red_flower",
  "red_mushroom",
  "red_tulip",
  "rose_bush",
  "sculk_vein",
  "sulfur_spike",
  "sea_pickle",
  "seagrass",
  "short_dry_grass",
  "short_grass",
  "small_dripleaf_block",
  "soul_campfire",
  "sunflower",
  "tall_dry_grass",
  "tall_grass",
  "torch",
  "torchflower",
  "tripwire_hook",
  "turtle_egg",
  "vine",
  "warped_fungus",
  "warped_roots",
  "waterlily",
  "web",
  "wheat",
  "white_tulip",
  "wildflowers",
  "wither_rose"
]);

const itemProfileSuffixes = [
  "_amethyst_bud",
  "_bush",
  "_cake",
  "_campfire",
  "_candle",
  "_coral",
  "_coral_fan",
  "_door",
  "_eyeblossom",
  "_flower",
  "_frame",
  "_fungus",
  "_hanging_sign",
  "_ladder",
  "_mushroom",
  "_plant",
  "_propagule",
  "_rail",
  "_roots",
  "_sapling",
  "_sign",
  "_sulfur_spike",
  "_torch",
  "_tulip",
  "_vine",
  "_vines"
];

/**
 * Returns the path portion of a namespaced item identifier.
 *
 * @param {string} typeId Item type identifier.
 * @returns {string}
 */
function getIdentifierPath(typeId) {
  const separator = typeId.indexOf(":");
  return separator >= 0 ? typeId.slice(separator + 1) : typeId;
}

/**
 * Tests whether an identifier matches an exact path or a path suffix.
 *
 * @param {string} path Identifier path.
 * @param {ReadonlySet<string>} exactIds Exact path matches.
 * @param {ReadonlyArray<string>} suffixes Path suffix matches.
 * @returns {boolean}
 */
function matchesProfile(path, exactIds, suffixes) {
  return exactIds.has(path) || suffixes.some((suffix) => path.endsWith(suffix));
}

/**
 * Returns whether an item identifier resolves to a registered block type.
 *
 * @param {string} typeId Item type identifier.
 * @returns {boolean}
 */
function isBlockType(typeId) {
  try {
    BlockPermutation.resolve(typeId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Selects the visual profile used to render an item on a Drawer face.
 *
 * Flat-item overrides are evaluated before block detection because many
 * placeable blocks use a two-dimensional inventory icon. Every remaining
 * registered block uses the three-dimensional block profile; unknown and
 * ordinary item identifiers use the flat item profile.
 *
 * @param {string | undefined} typeId Item type identifier.
 * @returns {"hidden" | "item" | "block"}
 */
export function resolveItemDisplayProfile(typeId) {
  if (typeof typeId !== "string" || typeId.length === 0) return ITEM_DISPLAY_PROFILES.HIDDEN;

  const path = getIdentifierPath(typeId);
  if (path.includes("seed") || matchesProfile(path, itemProfileIds, itemProfileSuffixes)) {
    return ITEM_DISPLAY_PROFILES.ITEM;
  }
  return isBlockType(typeId) ? ITEM_DISPLAY_PROFILES.BLOCK : ITEM_DISPLAY_PROFILES.ITEM;
}
