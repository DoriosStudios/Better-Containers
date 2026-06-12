import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const bp = join(root, "packs", "BP");
const rp = join(root, "packs", "RP");
const ns = "better_containers";

const bpUuid = "2f7a7a20-3b9b-45f4-9a55-f33a1d003a73";
const rpUuid = "9aa8d371-f33c-4323-889d-8611b7796e9f";

const tiers = [
  { id: "iron", label: "Iron", item: "minecraft:iron_ingot", single: 36, double: 72, rows: 4, doubleRows: 8, mapColor: "#b8b8b8" },
  { id: "gold", label: "Gold", item: "minecraft:gold_ingot", single: 45, double: 90, rows: 5, doubleRows: 10, mapColor: "#f4c542" },
  { id: "emerald", label: "Emerald", item: "minecraft:emerald", single: 54, double: 108, rows: 6, doubleRows: 12, mapColor: "#33b86b" },
  { id: "diamond", label: "Diamond", item: "minecraft:diamond", single: 63, double: 126, rows: 7, doubleRows: 14, mapColor: "#66d9e8" },
  { id: "netherite", label: "Netherite", item: "minecraft:netherite_ingot", single: 81, double: 162, rows: 9, doubleRows: 18, mapColor: "#3d3842" }
];

const modularScriptPaths = [
  "scripts/blocks/custom_chests.js",
  "scripts/containers/chest_definitions.js",
  "scripts/containers/container_entities.js",
  "scripts/containers/container_inventory.js",
  "scripts/containers/container_locations.js"
];

const modularScriptTemplates = new Map(
  modularScriptPaths.map((relativePath) => [
    relativePath,
    readFileSync(join(bp, ...relativePath.split("/")), "utf8")
  ])
);

function writeJson(path, value) {
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function writeModularChestScripts() {
  for (const [relativePath, content] of modularScriptTemplates) {
    writeFile(join(bp, ...relativePath.split("/")), content);
  }
}

function blockJson(tier) {
  return {
    format_version: "1.26.0",
    "minecraft:block": {
      description: {
        identifier: `${ns}:${tier.id}_chest`,
        menu_category: {
          category: "construction",
          group: `${ns}:itemGroup.name.ore_chests`
        },
        traits: {
          "minecraft:placement_direction": {
            enabled_states: ["minecraft:cardinal_direction"]
          }
        },
        states: {
          [`${ns}:selection`]: [false, true]
        }
      },
      permutations: [
        {
          condition: `q.block_state('${ns}:selection') == true`,
          components: {
            "minecraft:selection_box": {
              origin: [-7.5, 0, -7.5],
              size: [15, 15, 15]
            }
          }
        }
      ],
      components: {
        "minecraft:geometry": "geometry.better_containers.chest",
        "minecraft:material_instances": {
          "*": {
            texture: "better_containers_vanilla_chest",
            render_method: "alpha_test"
          }
        },
        "minecraft:item_visual": {
          geometry: "geometry.better_containers.chest",
          material_instances: {
            "*": {
              texture: "better_containers_vanilla_chest"
            }
          }
        },
        "minecraft:map_color": tier.mapColor,
        "minecraft:destructible_by_mining": { seconds_to_destroy: 2 },
        "minecraft:destructible_by_explosion": { explosion_resistance: 2 },
        "minecraft:collision_box": {
          origin: [-7.5, 0, -7.5],
          size: [15, 15, 15]
        },
        "minecraft:selection_box": {
          origin: [-7.5, 0, -7.5],
          size: [15, 15, 15]
        },
        "minecraft:destruction_particles": {
          texture: "better_containers_vanilla_chest"
        },
        "minecraft:light_dampening": 0,
        "minecraft:movable": { movement_type: "immovable" },
        "minecraft:liquid_detection": {
          detection_rules: [
            { can_contain_liquid: true, liquid_type: "water" }
          ]
        },
        "minecraft:precipitation_interactions": {
          precipitation_behavior: "obstruct_rain"
        },
        [`${ns}:chest`]: {},
        "tag:minecraft:is_axe_item_destructible": {}
      }
    }
  };
}

function entityJson(tier, isDouble) {
  const id = isDouble ? `${tier.id}_double_chest_entity` : `${tier.id}_chest_entity`;
  const inventorySize = isDouble ? tier.double : tier.single;
  const family = isDouble
    ? [`${ns}:tile_entity`, `${ns}:custom_chest`, `${ns}:double_custom_chest`, "inanimate", "nolife"]
    : [`${ns}:tile_entity`, `${ns}:custom_chest`, "inanimate", "nolife"];

  const componentGroups = {
    [`${ns}:instant_despawn`]: { "minecraft:instant_despawn": {} },
    [`${ns}:open_close`]: {
      "minecraft:entity_sensor": {
        relative_range: true,
        subsensors: [
          {
            event: `${ns}:close`,
            maximum_count: 1,
            minimum_count: 1,
            event_filters: {
              all_of: [
                { test: "has_container_open", operator: "==", subject: "other", value: false },
                { test: "bool_property", domain: `${ns}:is_opened`, value: true }
              ]
            },
            range: [5, 5],
            cooldown: 0.1
          },
          {
            range: [5, 5],
            cooldown: 0,
            minimum_count: 1,
            event_filters: {
              any_of: [
                { test: "has_equipment_tag", subject: "other", operator: "==", domain: "hand", value: "minecraft:is_axe" }
              ]
            },
            event: `${ns}:compact`
          }
        ]
      }
    },
    [`${ns}:closing`]: {
      "minecraft:behavior.timer_flag_1": {
        cooldown_range: 0,
        duration_range: 0.59,
        on_end: { event: `${ns}:closed` }
      }
    }
  };

  if (isDouble) {
    const hitbox = (x, z, width = 0.25) => ({ width, height: 0.5, pivot: [x, 0.25, z] });
    const outerRingNorthSouth = [
      ...[-0.8, -0.4, 0, 0.4, 0.8].flatMap((x) => [hitbox(x, -0.4375), hitbox(x, 0.4375)]),
      ...[-0.25, 0, 0.25].flatMap((z) => [hitbox(-0.9375, z, 0.2), hitbox(0.9375, z, 0.2)])
    ];
    const outerRingWestEast = [
      ...[-0.8, -0.4, 0, 0.4, 0.8].flatMap((z) => [hitbox(-0.4375, z), hitbox(0.4375, z)]),
      ...[-0.25, 0, 0.25].flatMap((x) => [hitbox(x, -0.9375, 0.2), hitbox(x, 0.9375, 0.2)])
    ];

    Object.assign(componentGroups, {
      [`${ns}:north_south`]: {
        "minecraft:custom_hit_test": {
          hitboxes: outerRingNorthSouth
        },
        "minecraft:mark_variant": { value: 0 }
      },
      [`${ns}:west_east`]: {
        "minecraft:custom_hit_test": {
          hitboxes: outerRingWestEast
        },
        "minecraft:mark_variant": { value: 1 }
      },
      [`${ns}:compact_north_south`]: {
        "minecraft:collision_box": { width: 0, height: 0 }
      },
      [`${ns}:compact_west_east`]: {
        "minecraft:collision_box": { width: 0, height: 0 }
      }
    });
  } else {
    Object.assign(componentGroups, {
      [`${ns}:compact`]: {
        "minecraft:collision_box": { width: 0, height: 0 },
        "minecraft:timer": { time: 0.1, time_down_event: { event: `${ns}:normal` } }
      },
      [`${ns}:normal`]: {
        "minecraft:collision_box": { width: 1, height: 0.5 }
      }
    });
  }

  const events = {
    "minecraft:entity_spawned": isDouble
      ? {
          remove: { component_groups: [`${ns}:closing`] },
          add: { component_groups: [`${ns}:open_close`] }
        }
      : {
          remove: { component_groups: [`${ns}:closing`] },
          add: { component_groups: [`${ns}:normal`] }
        },
    [`${ns}:despawn`]: {
      add: { component_groups: [`${ns}:instant_despawn`] }
    },
    [`${ns}:instant_despawn`]: {
      add: { component_groups: [`${ns}:instant_despawn`] }
    },
    [`${ns}:open`]: {
      remove: { component_groups: [`${ns}:closing`] },
      set_property: { [`${ns}:is_opened`]: true }
    },
    [`${ns}:close`]: {
      add: { component_groups: [`${ns}:closing`] },
      set_property: { [`${ns}:is_opened`]: false }
    },
    [`${ns}:open_close`]: {
      trigger: `${ns}:open`,
      add: { component_groups: [`${ns}:open_close`] }
    },
    [`${ns}:closed`]: { remove: { component_groups: [`${ns}:closing`] } }
  };

  if (isDouble) {
    Object.assign(events, {
      [`${ns}:north_south`]: { add: { component_groups: [`${ns}:north_south`] } },
      [`${ns}:west_east`]: { add: { component_groups: [`${ns}:west_east`] } },
      [`${ns}:compact`]: {
        sequence: [
          {
            filters: { test: "is_mark_variant", operator: "==", value: 0 },
            add: { component_groups: [`${ns}:compact_north_south`] },
            queue_command: { command: [`scriptevent ${ns}:compact`] }
          },
          {
            filters: { test: "is_mark_variant", operator: "==", value: 1 },
            add: { component_groups: [`${ns}:compact_west_east`] },
            queue_command: { command: [`scriptevent ${ns}:compact`] }
          }
        ]
      },
      [`${ns}:normal_north_south`]: {
        remove: { component_groups: [`${ns}:compact_north_south`] },
        queue_command: { command: [`scriptevent ${ns}:normal`] }
      },
      [`${ns}:normal_west_east`]: {
        remove: { component_groups: [`${ns}:compact_west_east`] },
        queue_command: { command: [`scriptevent ${ns}:normal`] }
      }
    });
  } else {
    Object.assign(events, {
      [`${ns}:compact`]: {
        remove: { component_groups: [`${ns}:normal`] },
        add: { component_groups: [`${ns}:compact`] }
      },
      [`${ns}:normal`]: {
        remove: { component_groups: [`${ns}:compact`] },
        add: { component_groups: [`${ns}:normal`] }
      }
    });
  }

  return {
    format_version: "1.21.90",
    "minecraft:entity": {
      description: {
        identifier: `${ns}:${id}`,
        is_summonable: true,
        properties: {
          [`${ns}:rotation`]: {
            client_sync: true,
            type: "enum",
            default: "north",
            values: ["north", "south", "west", "east"]
          },
          [`${ns}:is_opened`]: {
            client_sync: true,
            type: "bool",
            default: false
          },
          [`${ns}:chest_type`]: {
            client_sync: true,
            type: "enum",
            default: tier.id,
            values: tiers.map((entry) => entry.id)
          }
        }
      },
      component_groups: componentGroups,
      components: {
        "minecraft:damage_sensor": { triggers: { cause: "all", deals_damage: "no" } },
        "minecraft:type_family": { family },
        "minecraft:rotation_axis_aligned": {},
        "minecraft:body_rotation_blocked": {},
        "minecraft:nameable": { allow_name_tag_renaming: false, always_show: false },
        "minecraft:collision_box": isDouble ? { width: 0, height: 0 } : { width: 0.1, height: 0.1 },
        "minecraft:health": { value: 1, min: 1 },
        "minecraft:fire_immune": {},
        "minecraft:knockback_resistance": { value: 100, max: 100 },
        "minecraft:inventory": { container_type: "container", inventory_size: inventorySize, can_be_siphoned_from: true },
        "minecraft:pushable": { is_pushable: false, is_pushable_by_piston: false },
        "minecraft:physics": { has_gravity: false, has_collision: false },
        "minecraft:inside_block_notifier": {
          block_list: tiers.map((entry) => ({
            block: { name: `${ns}:${entry.id}_chest` },
            exited_block_event: { event: `${ns}:despawn` }
          }))
        },
        "minecraft:on_death": { event: `${ns}:instant_despawn` },
        "minecraft:persistent": {}
      },
      events
    }
  };
}

function recipeJson(tier) {
  return {
    format_version: "1.21.90",
    "minecraft:recipe_shaped": {
      description: {
        identifier: `${ns}:${tier.id}_chest`
      },
      tags: ["crafting_table"],
      pattern: ["###", "#C#", "###"],
      key: {
        "#": { item: tier.item },
        C: { item: "minecraft:chest" }
      },
      result: {
        item: `${ns}:${tier.id}_chest`,
        count: 1
      },
      unlock: [
        {
          item: "minecraft:chest"
        }
      ]
    }
  };
}

function uiPanel(tier, isDouble) {
  const prefix = isDouble ? `${tier.id}_double_chest` : `${tier.id}_chest`;
  const namespaceName = prefix;
  const panelName = `small_${prefix}_panel`;
  const topName = `small_${prefix}_top_half`;
  const label = "chest.chest_label";
  const rows = isDouble ? tier.doubleRows : tier.rows;
  const gridHeight = rows * 18;
  const rootWidth = tier.id === "netherite" ? 180 : 176;

  return {
    namespace: namespaceName,
    [panelName]: {
      type: "panel",
      controls: [
        { "container_gamepad_helpers@common.container_gamepad_helpers": {} },
        {
          "selected_item_details_factory@common.selected_item_details_factory": {
            control_name: "@chest.selected_item_details"
          }
        },
        {
          "item_lock_notification_factory@common.item_lock_notification_factory": {
            control_name: "@common.item_lock_notification"
          }
        },
        {
          "root_panel@common.root_panel": {
            size: [rootWidth, 186],
            layer: 1,
            controls: [
              { "common_panel@common.common_panel": {} },
              {
                chest_panel: {
                  type: "panel",
                  layer: 5,
                  controls: [
                    { [`${topName}@${namespaceName}.${topName}`]: {} },
                    { "inventory_panel_bottom_half_with_label@common.inventory_panel_bottom_half_with_label": {} },
                    { "hotbar_grid@common.hotbar_grid_template": {} },
                    { "inventory_take_progress_icon_button@common.inventory_take_progress_icon_button": {} },
                    { "flying_item_renderer@common.flying_item_renderer": { layer: 15 } }
                  ]
                }
              },
              { "inventory_selected_icon_button@common.inventory_selected_icon_button": {} },
              { "gamepad_cursor@common.gamepad_cursor_button": {} }
            ]
          }
        }
      ]
    },
    [topName]: {
      type: "panel",
      size: ["100%", 132],
      offset: [0, 11],
      anchor_to: "top_left",
      anchor_from: "top_left",
      controls: [
        { [`chest_label@${label}`]: {} },
        {
          "scrolling_panel@common.scrolling_panel": {
            offset: isDouble || tier.id !== "iron" ? [9, -18] : [0, -18],
            $show_background: isDouble || tier.id !== "iron" ? false : undefined,
            size: isDouble || tier.id !== "iron" ? [179, 72] : [162, 72],
            $scroll_view_port_offset: isDouble || tier.id !== "iron" ? [0, 0] : undefined,
            $scroll_view_port_offset_touch: isDouble || tier.id !== "iron" ? [0, 0] : undefined,
            "$scrolling_content|default": `${namespaceName}.custom_grid`
          }
        }
      ]
    },
    custom_grid: {
      type: "grid",
      size: [162, gridHeight],
      anchor_from: "top_left",
      anchor_to: "top_left",
      grid_dimensions: [9, rows],
      grid_item_template: "chest.chest_grid_item",
      collection_name: "container_items"
    }
  };
}

function stripUndefined(value) {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, stripUndefined(entry)])
    );
  }
  return value;
}

function clientEntityJson(tier, isDouble) {
  const id = isDouble ? `${tier.id}_double_chest_entity` : `${tier.id}_chest_entity`;
  return {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: `${ns}:${id}`,
        materials: { default: "entity_alphatest" },
        textures: {
          default: "textures/entity/chest/normal"
        },
        geometry: {
          default: isDouble ? "geometry.better_containers.double_chest_entity" : "geometry.better_containers.chest_entity"
        },
        render_controllers: ["controller.render.default"],
        spawn_egg: {
          texture: "spawn_egg",
          texture_index: 0
        }
      }
    }
  };
}

function localizedTierLabel(tier) {
  const labels = {
    iron: "Hierro",
    gold: "Oro",
    emerald: "Esmeralda",
    diamond: "Diamante",
    netherite: "Netherite"
  };
  return labels[tier.id] ?? tier.label;
}

function titleCandidates(tier, isDouble) {
  const entityIdTitle = `entity.${ns}:${tier.id}_${isDouble ? "double_chest" : "chest"}_entity.name`;
  const legacyTitle = `entity.${ns}:${tier.id}_${isDouble ? "double_chest" : "chest"}.name`;
  const englishTitle = isDouble ? `${tier.label} Double Chest` : `${tier.label} Chest`;
  const spanishTitle = isDouble ? `Cofre doble de ${localizedTierLabel(tier)}` : `Cofre de ${localizedTierLabel(tier)}`;
  return [entityIdTitle, legacyTitle, englishTitle, spanishTitle];
}

function singleChestGeometry() {
  return {
    format_version: "1.12.0",
    "minecraft:geometry": [
      {
        description: {
          identifier: "geometry.better_containers.chest",
          texture_width: 64,
          texture_height: 64,
          visible_bounds_width: 2,
          visible_bounds_height: 1.5,
          visible_bounds_offset: [0, 0.75, 0]
        },
        bones: [
          {
            name: "chest",
            pivot: [0, 0, 0],
            cubes: [
              { origin: [-7, 0, -7], size: [14, 10, 14], uv: [0, 19] },
              { origin: [-7, 10, -7], size: [14, 4, 14], uv: [0, 0] },
              { origin: [-1, 6, -8], size: [2, 4, 1], uv: [0, 0] }
            ]
          }
        ]
      }
    ]
  };
}

function doubleChestGeometry() {
  return {
    format_version: "1.12.0",
    "minecraft:geometry": [
      {
        description: {
          identifier: "geometry.better_containers.double_chest",
          texture_width: 128,
          texture_height: 64,
          visible_bounds_width: 3,
          visible_bounds_height: 1.5,
          visible_bounds_offset: [0, 0.75, 0]
        },
        bones: [
          {
            name: "double_chest",
            pivot: [0, 0, 0],
            cubes: [
              { origin: [-15, 0, -7], size: [30, 10, 14], uv: [0, 19] },
              { origin: [-15, 10, -7], size: [30, 4, 14], uv: [0, 0] },
              { origin: [-1, 6, -8], size: [2, 4, 1], uv: [0, 0] }
            ]
          }
        ]
      }
    ]
  };
}

function entityChestGeometry() {
  const geometry = singleChestGeometry();
  geometry["minecraft:geometry"][0].description.identifier = "geometry.better_containers.chest_entity";
  return geometry;
}

function entityDoubleChestGeometry() {
  const geometry = doubleChestGeometry();
  geometry["minecraft:geometry"][0].description.identifier = "geometry.better_containers.double_chest_entity";
  return geometry;
}

writeJson(join(bp, "manifest.json"), {
  format_version: 2,
  metadata: {
    product_type: "addon",
    authors: ["Better Containers"]
  },
  header: {
    name: "Better Containers BP",
    description: "Custom ore chest behavior pack",
    min_engine_version: [1, 21, 90],
    uuid: bpUuid,
    version: [1, 0, 0]
  },
  modules: [
    { type: "data", uuid: "3ac9ea00-ae96-433a-95c0-6d53b0176be8", version: [1, 0, 0] },
    { type: "script", language: "javascript", uuid: "f47b7495-010a-4c0c-a18d-12d85ac526fb", entry: "scripts/main.js", version: [1, 0, 0] }
  ],
  dependencies: [
    { uuid: rpUuid, version: [1, 0, 0] },
    { module_name: "@minecraft/server", version: "2.6.0" }
  ]
});

writeJson(join(rp, "manifest.json"), {
  format_version: 2,
  metadata: {
    product_type: "addon",
    authors: ["Better Containers"]
  },
  header: {
    name: "Better Containers RP",
    description: "Custom ore chest resource pack",
    min_engine_version: [1, 21, 90],
    uuid: rpUuid,
    version: [1, 0, 0]
  },
  modules: [
    { type: "resources", uuid: "49d82865-cfa7-4e73-98af-3012521a835b", version: [1, 0, 0] }
  ],
  dependencies: [
    { uuid: bpUuid, version: [1, 0, 0] }
  ]
});

writeFile(join(bp, "scripts", "main.js"), `import "./blocks/custom_chests.js";\n`);

// Legacy inline script kept temporarily as historical generator context.
// The modular script writer below is the authoritative output.
if (false) writeFile(join(bp, "scripts", "blocks", "custom_chests.js"), `import { system, world } from "@minecraft/server";

const CHEST_DEFINITIONS = {
${tiers.map((tier) => `  ${tier.id}: {
    blockId: "${ns}:${tier.id}_chest",
    singleEntityId: "${ns}:${tier.id}_chest_entity",
    doubleEntityId: "${ns}:${tier.id}_double_chest_entity"
  }`).join(",\n")}
};

const CHEST_COMPONENT_ID = "${ns}:chest";
const CHEST_TYPES = Object.keys(CHEST_DEFINITIONS);
const CHEST_BLOCK_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].blockId));
const SINGLE_ENTITY_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].singleEntityId));
const DOUBLE_ENTITY_IDS = new Set(CHEST_TYPES.map((type) => CHEST_DEFINITIONS[type].doubleEntityId));

function getChestTypeFromBlockId(blockId) {
  return CHEST_TYPES.find((type) => CHEST_DEFINITIONS[type].blockId === blockId);
}

function getSingleChestTag(type, location) {
  return \`chest_\${type}_at_\${location.x}_\${location.y}_\${location.z}\`;
}

function getDoubleChestTag(type, locationA, locationB) {
  return \`chest_\${type}_double_at_\${locationA.x}_\${locationA.y}_\${locationA.z}_and_\${locationB.x}_\${locationB.y}_\${locationB.z}\`;
}

function getRotation(block) {
  return block.permutation.getState?.("minecraft:cardinal_direction") ?? "south";
}

function getDoubleSideDirections(rotation) {
  return rotation === "north" || rotation === "south"
    ? [{ dx: 1, dz: 0 }, { dx: -1, dz: 0 }]
    : [{ dx: 0, dz: 1 }, { dx: 0, dz: -1 }];
}

function locationsEqual(a, b) {
  return a?.x === b?.x && a?.y === b?.y && a?.z === b?.z;
}

function getDoubleBlockPositions(entity) {
  const { x, y, z } = entity.location;
  const rotation = entity.getProperty?.("${ns}:rotation");
  const iy = Math.floor(y);
  const cx = x - 0.5;
  const cz = z - 0.5;

  if (rotation === "north" || rotation === "south") {
    const bz = Math.round(cz);
    return [
      { x: Math.round(cx - 0.5), y: iy, z: bz },
      { x: Math.round(cx + 0.5), y: iy, z: bz }
    ];
  }

  if (rotation === "west" || rotation === "east") {
    const bx = Math.round(cx);
    return [
      { x: bx, y: iy, z: Math.round(cz - 0.5) },
      { x: bx, y: iy, z: Math.round(cz + 0.5) }
    ];
  }

  return [
    { x: Math.round(cx - 0.5), y: iy, z: Math.round(cz) },
    { x: Math.round(cx + 0.5), y: iy, z: Math.round(cz) }
  ];
}

function setSelectionForBlocks(dimension, positions, value) {
  for (const position of positions) {
    try {
      const block = dimension.getBlock(position);
      if (!block || !CHEST_BLOCK_IDS.has(block.typeId)) continue;
      block.setPermutation(block.permutation.withState("${ns}:selection", value));
    } catch {}
  }
}

function getCenteredSingleEntityLocation(location) {
  return {
    x: location.x + 0.5,
    y: location.y + 0.25,
    z: location.z + 0.5
  };
}

function getCenteredDoubleEntityLocation(locationA, locationB) {
  return {
    x: (locationA.x + locationB.x) / 2 + 0.5,
    y: locationA.y + 0.25,
    z: (locationA.z + locationB.z) / 2 + 0.5
  };
}

function snapshotInventory(entity) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return [];

    const items = [];
    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      items[slot] = item?.clone?.() ?? item;
    }
    return items;
  } catch {
    return [];
  }
}

function restoreInventoryOrDropAtOffset(entity, items, startSlot, dropLocation = entity.location) {
  try {
    const toInventory = entity.getComponent("inventory")?.container;
    if (!toInventory) {
      dropInventoryItems(entity.dimension, items, dropLocation);
      return;
    }

    const maxSlots = toInventory.size;

    for (let slot = 0; slot < items.length; slot++) {
      const item = items[slot];
      if (!item) continue;
      const itemStack = item?.clone?.() ?? item;
      const targetSlot = startSlot + slot;

      if (targetSlot < maxSlots) {
        toInventory.setItem(targetSlot, itemStack);
      } else {
        entity.dimension.spawnItem(itemStack?.clone?.() ?? itemStack, dropLocation);
      }
    }
  } catch {}
}

function transferInventory(fromEntity, toEntity) {
  try {
    restoreInventoryOrDropAtOffset(toEntity, snapshotInventory(fromEntity), 0, fromEntity.location);
  } catch {}
}

function transferInventoryAtOffset(fromEntity, toEntity, startSlot) {
  try {
    restoreInventoryOrDropAtOffset(toEntity, snapshotInventory(fromEntity), startSlot, fromEntity.location);
  } catch {}
}

function splitDoubleChestInventory(items, locationA, locationB, remainingLocation) {
  const halfSize = Math.floor(items.length / 2);
  const firstHalf = items.slice(0, halfSize);
  const secondHalf = items.slice(halfSize);

  if (locationsEqual(remainingLocation, locationA)) {
    return { remainingItems: firstHalf, brokenItems: secondHalf };
  }

  return { remainingItems: secondHalf, brokenItems: firstHalf };
}

function clearInventory(entity) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return;

    for (let slot = 0; slot < container.size; slot++) {
      container.setItem(slot, undefined);
    }
  } catch {}
}

function dropInventory(entity, location = entity.location) {
  try {
    const container = entity.getComponent("inventory")?.container;
    if (!container) return;

    for (let slot = 0; slot < container.size; slot++) {
      const item = container.getItem(slot);
      if (!item) continue;
      entity.dimension.spawnItem(item, location);
      container.setItem(slot, undefined);
    }
  } catch {}
}

function dropInventoryItems(dimension, items, location) {
  try {
    for (const item of items) {
      if (!item) continue;
      dimension.spawnItem(item?.clone?.() ?? item, location);
    }
  } catch {}
}

function removeEntity(entity) {
  try {
    entity.remove();
  } catch {}
}

function clearLegacyNameTags() {
  for (const dimensionId of ["overworld", "nether", "the_end"]) {
    let dimension;
    try {
      dimension = world.getDimension(dimensionId);
    } catch {
      continue;
    }

    for (const type of CHEST_TYPES) {
      const definition = CHEST_DEFINITIONS[type];
      for (const entityId of [definition.singleEntityId, definition.doubleEntityId]) {
        for (const entity of dimension.getEntities({ type: entityId })) {
          if (!entity.nameTag) continue;
          try {
            entity.nameTag = "";
          } catch {}
        }
      }
    }
  }
}

function setChestProperties(entity, type) {
  entity.setProperty?.("${ns}:chest_type", type);
}

function getSingleChestNameTag(type) {
  return \`entity.${ns}:\${type}_chest.name\`;
}

function getDoubleChestNameTag(type) {
  return \`entity.${ns}:\${type}_double_chest.name\`;
}

function findDoubleChestEntityAtBlock(dimension, type, location) {
  const definition = CHEST_DEFINITIONS[type];
  if (!definition) return undefined;

  for (const entity of dimension.getEntities({ type: definition.doubleEntityId })) {
    for (const tag of entity.getTags()) {
      const prefix = \`chest_\${type}_double_at_\`;
      if (!tag.startsWith(prefix)) continue;

      const [first, second] = tag.replace(prefix, "").split("_and_");
      if (!first || !second) continue;

      const [x1, y1, z1] = first.split("_").map(Number);
      const [x2, y2, z2] = second.split("_").map(Number);
      const locationA = { x: x1, y: y1, z: z1 };
      const locationB = { x: x2, y: y2, z: z2 };
      const firstMatches = locationsEqual(locationA, location);
      const secondMatches = locationsEqual(locationB, location);

      if (firstMatches || secondMatches) {
        return {
          entity,
          locationA,
          locationB,
          otherLocation: firstMatches ? locationB : locationA
        };
      }
    }
  }

  return undefined;
}

function createSingleChestEntity(block, dimension, type, rotation) {
  const definition = CHEST_DEFINITIONS[type];
  if (!definition) return;

  const location = block.location;
  const entity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(location));

  if (!entity) return;

  entity.setProperty?.("${ns}:rotation", rotation);
  setChestProperties(entity, type);
  entity.addTag(getSingleChestTag(type, location));
  entity.triggerEvent("${ns}:open_close");

  try {
    block.setPermutation(block.permutation.withState("${ns}:selection", false));
  } catch {}
}

function createDoubleChestEntity(block, dimension, type, rotation, neighborLocation) {
  const definition = CHEST_DEFINITIONS[type];
  if (!definition) return;

  const location = block.location;
  const doubleEntity = dimension.spawnEntity(definition.doubleEntityId, getCenteredDoubleEntityLocation(location, neighborLocation));

  if (!doubleEntity) return;

  doubleEntity.setProperty?.("${ns}:rotation", rotation);
  setChestProperties(doubleEntity, type);
  doubleEntity.addTag(getDoubleChestTag(type, location, neighborLocation));
  doubleEntity.triggerEvent(rotation === "north" || rotation === "south" ? "${ns}:north_south" : "${ns}:west_east");
  doubleEntity.triggerEvent("${ns}:open_close");

  setSelectionForBlocks(dimension, [location, neighborLocation], true);

  const doubleInventory = doubleEntity.getComponent("inventory")?.container;
  const halfSize = Math.floor((doubleInventory?.size ?? 0) / 2);

  for (const chestLocation of [location, neighborLocation]) {
    const singleTag = getSingleChestTag(type, chestLocation);
    const oldEntity = dimension.getEntities({ tags: [singleTag] })[0];
    if (!oldEntity) continue;
    const startSlot = locationsEqual(chestLocation, location) ? 0 : halfSize;
    transferInventoryAtOffset(oldEntity, doubleEntity, startSlot);
    clearInventory(oldEntity);
    removeEntity(oldEntity);
  }
}

function handleChestPlace(block, dimension) {
  if (!CHEST_BLOCK_IDS.has(block.typeId)) return;

  const location = block.location;
  const type = getChestTypeFromBlockId(block.typeId);
  if (!type) return;

  const rotation = getRotation(block);
  const sideDirections = getDoubleSideDirections(rotation);

  let neighborLocation;
  for (const { dx, dz } of sideDirections) {
    const neighbor = dimension.getBlock({ x: location.x + dx, y: location.y, z: location.z + dz });
    if (!neighbor || neighbor.typeId !== block.typeId) continue;
    if (getRotation(neighbor) !== rotation) continue;
    if (findDoubleChestEntityAtBlock(dimension, type, neighbor.location)) continue;

    neighborLocation = neighbor.location;
    break;
  }

  if (neighborLocation) {
    createDoubleChestEntity(block, dimension, type, rotation, neighborLocation);
    return;
  }

  createSingleChestEntity(block, dimension, type, rotation);
}

function handleChestBreak(block, dimension, brokenBlockPermutation) {
  const brokenTypeId = brokenBlockPermutation?.type?.id ?? brokenBlockPermutation?.typeId ?? block.typeId;
  if (!CHEST_BLOCK_IDS.has(brokenTypeId)) return;

  const type = getChestTypeFromBlockId(brokenTypeId);
  if (!type) return;

  const definition = CHEST_DEFINITIONS[type];
  const location = block.location;
  const singleTag = getSingleChestTag(type, location);

  for (const entity of dimension.getEntities({ tags: [singleTag] })) {
    dropInventory(entity);
    removeEntity(entity);
  }

  const doubleChest = findDoubleChestEntityAtBlock(dimension, type, location);
  if (!doubleChest) return;

  const { entity, locationA, locationB, otherLocation } = doubleChest;
  const otherBlock = dimension.getBlock(otherLocation);
  const items = snapshotInventory(entity);

  if (otherBlock?.typeId === brokenTypeId) {
    const { remainingItems, brokenItems } = splitDoubleChestInventory(items, locationA, locationB, otherLocation);
    const newSingleEntity = dimension.spawnEntity(definition.singleEntityId, getCenteredSingleEntityLocation(otherLocation));

    if (newSingleEntity) {
      newSingleEntity.setProperty?.("${ns}:rotation", getRotation(otherBlock));
      setChestProperties(newSingleEntity, type);
      newSingleEntity.addTag(getSingleChestTag(type, otherLocation));
      newSingleEntity.triggerEvent("${ns}:open_close");
      restoreInventoryOrDropAtOffset(newSingleEntity, remainingItems, 0, getCenteredSingleEntityLocation(otherLocation));
      dropInventoryItems(dimension, brokenItems, getCenteredSingleEntityLocation(location));
    } else {
      dropInventoryItems(dimension, items, entity.location);
    }

    setSelectionForBlocks(dimension, [otherLocation], false);
  } else {
    dropInventoryItems(dimension, items, entity.location);
  }

  clearInventory(entity);
  removeEntity(entity);
}

function handleChestCompactState(id, sourceEntity) {
  if (!sourceEntity || (id !== "${ns}:compact" && id !== "${ns}:normal")) return;
  if (!DOUBLE_ENTITY_IDS.has(sourceEntity.typeId)) return;

  setSelectionForBlocks(
    sourceEntity.dimension,
    getDoubleBlockPositions(sourceEntity),
    id === "${ns}:normal"
  );
}

system.beforeEvents.startup.subscribe((event) => {
  event.blockComponentRegistry.registerCustomComponent(CHEST_COMPONENT_ID, {
    onPlace({ block, dimension }) {
      handleChestPlace(block, dimension);
    },
    onPlayerBreak({ block, dimension, brokenBlockPermutation }) {
      handleChestBreak(block, dimension, brokenBlockPermutation);
    }
  });
});

world.afterEvents.playerInteractWithEntity.subscribe(({ target }) => {
  if (!target) return;
  if (!SINGLE_ENTITY_IDS.has(target.typeId) && !DOUBLE_ENTITY_IDS.has(target.typeId)) return;

  target.triggerEvent("${ns}:open_close");
  target.setProperty?.("${ns}:is_opened", true);
});

system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
  handleChestCompactState(id, sourceEntity);
});

system.runInterval(clearLegacyNameTags, 100);
`);

writeModularChestScripts();

for (const tier of tiers) {
  writeJson(join(bp, "blocks", "chests", `${tier.id}_chest.json`), blockJson(tier));
  writeJson(join(bp, "entities", "chests", `${tier.id}_chest_entity.json`), entityJson(tier, false));
  writeJson(join(bp, "entities", "chests", `${tier.id}_double_chest_entity.json`), entityJson(tier, true));
  writeJson(join(bp, "recipes", "chests", `${tier.id}_chest.json`), recipeJson(tier));
  writeJson(join(rp, "ui", "ore_chests", "single_chests", `${tier.id}_chest.json`), stripUndefined(uiPanel(tier, false)));
  writeJson(join(rp, "ui", "ore_chests", "double_chests", `${tier.id}_double_chest.json`), stripUndefined(uiPanel(tier, true)));
  writeJson(join(rp, "entity", "chest", `${tier.id}_chest_entity.json`), clientEntityJson(tier, false));
  writeJson(join(rp, "entity", "chest", `${tier.id}_double_chest_entity.json`), clientEntityJson(tier, true));
}

writeJson(join(bp, "item_catalog", "crafting_item_catalog.json"), {
  format_version: "1.21.60",
  "minecraft:crafting_items_catalog": {
    categories: [
      {
        category_name: "construction",
        groups: [
          {
            group_identifier: {
              icon: `${ns}:iron_chest`,
              name: `${ns}:itemGroup.name.ore_chests`
            },
            items: tiers.map((tier) => `${ns}:${tier.id}_chest`)
          }
        ]
      }
    ]
  }
});

writeJson(join(rp, "textures", "terrain_texture.json"), {
  resource_pack_name: "Better Containers",
  texture_name: "atlas.terrain",
  texture_data: {
    better_containers_vanilla_chest: {
      textures: "textures/entity/chest/normal"
    }
  }
});

writeJson(join(rp, "models", "blocks", "chest.geo.json"), singleChestGeometry());
writeJson(join(rp, "models", "blocks", "double_chest.geo.json"), doubleChestGeometry());
writeJson(join(rp, "models", "entity", "chest_entity.geo.json"), entityChestGeometry());
writeJson(join(rp, "models", "entity", "double_chest_entity.geo.json"), entityDoubleChestGeometry());

writeJson(join(rp, "ui", "_ui_defs.json"), {
  ui_defs: [
    "ui/chest_screen.json",
    ...tiers.map((tier) => `ui/ore_chests/single_chests/${tier.id}_chest.json`),
    ...tiers.map((tier) => `ui/ore_chests/double_chests/${tier.id}_double_chest.json`)
  ]
});

writeJson(join(rp, "ui", "chest_screen.json"), {
  namespace: "chest",
  small_chest_screen: {
    "$temp_container_title|default": "$container_title",
    modifications: [
      {
        array_name: "variables",
        operation: "insert_back",
        value: [
          ...tiers.flatMap((tier) => titleCandidates(tier, false).map((title) => ({
            requires: `($temp_container_title = '${title}')`,
            "$screen_content": `${tier.id}_chest.small_${tier.id}_chest_panel`,
            "$screen_bg_content": "common.screen_background"
          }))),
          ...tiers.flatMap((tier) => titleCandidates(tier, true).map((title) => ({
            requires: `($temp_container_title = '${title}')`,
            "$screen_content": `${tier.id}_double_chest.small_${tier.id}_double_chest_panel`,
            "$screen_bg_content": "common.screen_background"
          })))
        ]
      }
    ]
  }
});

writeFile(join(rp, "texts", "en_US.lang"), [
  `${ns}:itemGroup.name.ore_chests=Ore Chests`,
  ...tiers.flatMap((tier) => [
    `item.${ns}:${tier.id}_chest=${tier.label} Chest`,
    `tile.${ns}:${tier.id}_chest.name=${tier.label} Chest`,
    `entity.${ns}:${tier.id}_chest.name=${tier.label} Chest`,
    `entity.${ns}:${tier.id}_double_chest.name=${tier.label} Double Chest`,
    `entity.${ns}:${tier.id}_chest_entity.name=${tier.label} Chest`,
    `entity.${ns}:${tier.id}_double_chest_entity.name=${tier.label} Double Chest`
  ])
].join("\n") + "\n");

writeFile(join(rp, "texts", "es_MX.lang"), [
  `${ns}:itemGroup.name.ore_chests=Cofres de minerales`,
  ...tiers.flatMap((tier) => {
    const label = localizedTierLabel(tier);
    return [
      `item.${ns}:${tier.id}_chest=Cofre de ${label}`,
      `tile.${ns}:${tier.id}_chest.name=Cofre de ${label}`,
      `entity.${ns}:${tier.id}_chest.name=Cofre de ${label}`,
      `entity.${ns}:${tier.id}_double_chest.name=Cofre doble de ${label}`,
      `entity.${ns}:${tier.id}_chest_entity.name=Cofre de ${label}`,
      `entity.${ns}:${tier.id}_double_chest_entity.name=Cofre doble de ${label}`
    ];
  })
].join("\n") + "\n");

console.log("Generated Better Containers ore chests.");
await import("./generate_ore_barrels.mjs");
