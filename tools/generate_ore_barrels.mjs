import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const bp = join(root, "packs", "BP");
const rp = join(root, "packs", "RP");
const ns = "better_containers";

const tiers = [
  { id: "iron", label: "Iron", es: "Hierro", item: "minecraft:iron_ingot", slots: 36, rows: 4, mapColor: "#b8b8b8" },
  { id: "gold", label: "Gold", es: "Oro", item: "minecraft:gold_ingot", slots: 45, rows: 5, mapColor: "#f4c542" },
  { id: "emerald", label: "Emerald", es: "Esmeralda", item: "minecraft:emerald", slots: 54, rows: 6, mapColor: "#33b86b" },
  { id: "diamond", label: "Diamond", es: "Diamante", item: "minecraft:diamond", slots: 63, rows: 7, mapColor: "#66d9e8" },
  { id: "netherite", label: "Netherite", es: "Netherite", item: "minecraft:netherite_ingot", slots: 81, rows: 9, mapColor: "#3d3842" }
];

const uiKeys = {
  iron: "\\u00a7i\\u00a7s\\u00a7b",
  gold: "\\u00a7g\\u00a7s\\u00a7b",
  emerald: "\\u00a7e\\u00a7s\\u00a7b",
  diamond: "\\u00a7d\\u00a7s\\u00a7b",
  netherite: "\\u00a7n\\u00a7s\\u00a7b"
};

function writeFile(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function writeJson(path, value) {
  writeFile(path, `${JSON.stringify(value, null, 2).replace(/§/g, "\\u00a7")}\n`);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function uniqueBy(items, getKey) {
  const seen = new Set();
  return items.filter((item) => {
    const key = getKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function barrelBlockJson(tier) {
  return {
    format_version: "1.26.0",
    "minecraft:block": {
      description: {
        identifier: `${ns}:${tier.id}_barrel`,
        menu_category: {
          category: "construction",
          group: `${ns}:itemGroup.name.ore_chests`
        },
        traits: {
          "minecraft:placement_direction": {
            enabled_states: ["minecraft:cardinal_direction"]
          }
        }
      },
      components: {
        "minecraft:geometry": "geometry.better_containers.barrel",
        "minecraft:material_instances": {
          "*": {
            texture: "better_containers_empty",
            render_method: "alpha_test"
          }
        },
        "minecraft:item_visual": {
          geometry: "geometry.better_containers.barrel",
          material_instances: {
            "*": {
              texture: "better_containers_vanilla_barrel"
            }
          }
        },
        "minecraft:map_color": tier.mapColor,
        "minecraft:destructible_by_mining": {
          seconds_to_destroy: 2
        },
        "minecraft:destructible_by_explosion": {
          explosion_resistance: 2
        },
        "minecraft:collision_box": {
          origin: [-8, 0, -8],
          size: [16, 16, 16]
        },
        "minecraft:selection_box": {
          origin: [-8, 0, -8],
          size: [16, 16, 16]
        },
        "minecraft:destruction_particles": {
          texture: "better_containers_vanilla_barrel"
        },
        "minecraft:light_dampening": 0,
        "minecraft:movable": {
          movement_type: "immovable"
        },
        "minecraft:liquid_detection": {
          detection_rules: [
            {
              can_contain_liquid: true,
              liquid_type: "water"
            }
          ]
        },
        "minecraft:precipitation_interactions": {
          precipitation_behavior: "obstruct_rain"
        },
        [`${ns}:barrel`]: {},
        "tag:minecraft:is_axe_item_destructible": {}
      }
    }
  };
}

function barrelEntityJson(tier) {
  return {
    format_version: "1.21.90",
    "minecraft:entity": {
      description: {
        identifier: `${ns}:${tier.id}_barrel_entity`,
        is_summonable: true,
        properties: {
          [`${ns}:rotation`]: {
            client_sync: true,
            type: "enum",
            default: "south",
            values: ["north", "south", "west", "east"]
          },
          [`${ns}:is_opened`]: {
            client_sync: true,
            type: "bool",
            default: false
          },
          [`${ns}:barrel_type`]: {
            client_sync: true,
            type: "enum",
            default: tier.id,
            values: tiers.map((entry) => entry.id)
          }
        }
      },
      component_groups: {
        [`${ns}:instant_despawn`]: {
          "minecraft:instant_despawn": {}
        },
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
                    {
                      test: "has_container_open",
                      operator: "==",
                      subject: "other",
                      value: false
                    },
                    {
                      test: "bool_property",
                      domain: `${ns}:is_opened`,
                      value: true
                    }
                  ]
                },
                range: [5, 5],
                cooldown: 0.1
              }
            ]
          }
        },
        [`${ns}:closing`]: {
          "minecraft:behavior.timer_flag_1": {
            cooldown_range: 0,
            duration_range: 0.59,
            on_end: {
              event: `${ns}:closed`
            }
          }
        },
        [`${ns}:compact`]: {
          "minecraft:collision_box": {
            width: 0,
            height: 0
          },
          "minecraft:timer": {
            time: 0.1,
            time_down_event: {
              event: `${ns}:normal`
            }
          }
        },
        [`${ns}:normal`]: {
          "minecraft:collision_box": {
            width: 1,
            height: 0.5
          }
        }
      },
      components: {
        "minecraft:damage_sensor": {
          triggers: {
            cause: "all",
            deals_damage: "no"
          }
        },
        "minecraft:type_family": {
          family: [`${ns}:tile_entity`, `${ns}:custom_barrel`, "inanimate", "nolife"]
        },
        "minecraft:rotation_axis_aligned": {},
        "minecraft:body_rotation_blocked": {},
        "minecraft:nameable": {
          allow_name_tag_renaming: false,
          always_show: false
        },
        "minecraft:collision_box": {
          width: 0,
          height: 0
        },
        "minecraft:health": {
          value: 1,
          min: 1
        },
        "minecraft:fire_immune": {},
        "minecraft:knockback_resistance": {
          value: 100,
          max: 100
        },
        "minecraft:inventory": {
          container_type: "container",
          inventory_size: tier.slots,
          can_be_siphoned_from: true
        },
        "minecraft:pushable": {
          is_pushable: false,
          is_pushable_by_piston: false
        },
        "minecraft:physics": {
          has_gravity: false,
          has_collision: false
        },
        "minecraft:spell_effects": {
          add_effects: [
            {
              visible: false,
              effect: "invisibility",
              duration: "infinite"
            }
          ]
        },
        "minecraft:renders_when_invisible": {},
        "minecraft:inside_block_notifier": {
          block_list: tiers.map((entry) => ({
            block: {
              name: `${ns}:${entry.id}_barrel`
            },
            exited_block_event: {
              event: `${ns}:despawn`
            }
          }))
        },
        "minecraft:on_death": {
          event: `${ns}:instant_despawn`
        },
        "minecraft:persistent": {}
      },
      events: {
        "minecraft:entity_spawned": {
          remove: {
            component_groups: [`${ns}:closing`]
          },
          add: {
            component_groups: [`${ns}:compact`, `${ns}:open_close`]
          }
        },
        [`${ns}:despawn`]: {
          add: {
            component_groups: [`${ns}:instant_despawn`]
          }
        },
        [`${ns}:instant_despawn`]: {
          add: {
            component_groups: [`${ns}:instant_despawn`]
          }
        },
        [`${ns}:open`]: {
          remove: {
            component_groups: [`${ns}:closing`]
          },
          set_property: {
            [`${ns}:is_opened`]: true
          }
        },
        [`${ns}:close`]: {
          add: {
            component_groups: [`${ns}:closing`]
          },
          set_property: {
            [`${ns}:is_opened`]: false
          }
        },
        [`${ns}:open_close`]: {
          add: {
            component_groups: [`${ns}:open_close`]
          }
        },
        [`${ns}:closed`]: {
          remove: {
            component_groups: [`${ns}:closing`]
          }
        },
        [`${ns}:compact`]: {
          remove: {
            component_groups: [`${ns}:normal`]
          },
          add: {
            component_groups: [`${ns}:compact`]
          }
        },
        [`${ns}:normal`]: {
          remove: {
            component_groups: [`${ns}:compact`]
          },
          add: {
            component_groups: [`${ns}:normal`]
          }
        }
      }
    }
  };
}

function barrelClientEntityJson(tier) {
  return {
    format_version: "1.10.0",
    "minecraft:client_entity": {
      description: {
        identifier: `${ns}:${tier.id}_barrel_entity`,
        shadow_size: 0,
        materials: {
          default: "entity_alphatest"
        },
        textures: {
          default: "textures/blocks/barrel_side"
        },
        animations: {
          north: "animation.better_containers.tile_entity.north",
          south: "animation.better_containers.tile_entity.south",
          west: "animation.better_containers.tile_entity.west",
          east: "animation.better_containers.tile_entity.east"
        },
        scripts: {
          animate: [
            {
              north: "query.property('better_containers:rotation') == 'north'"
            },
            {
              south: "query.property('better_containers:rotation') == 'south'"
            },
            {
              west: "query.property('better_containers:rotation') == 'west'"
            },
            {
              east: "query.property('better_containers:rotation') == 'east'"
            }
          ]
        },
        geometry: {
          default: "geometry.better_containers.barrel_entity"
        },
        render_controllers: ["controller.render.default"]
      }
    }
  };
}

function barrelRecipeJson(tier) {
  return {
    format_version: "1.21.90",
    "minecraft:recipe_shaped": {
      description: {
        identifier: `${ns}:${tier.id}_barrel`
      },
      tags: ["crafting_table"],
      pattern: ["###", "#B#", "###"],
      key: {
        "#": {
          item: tier.item
        },
        B: {
          item: "minecraft:barrel"
        }
      },
      result: {
        item: `${ns}:${tier.id}_barrel`,
        count: 1
      },
      unlock: [
        {
          item: "minecraft:barrel"
        }
      ]
    }
  };
}

function barrelUiPanel(tier) {
  const namespaceName = `${tier.id}_barrel`;
  const panelName = `small_${tier.id}_barrel_panel`;
  const topName = `small_${tier.id}_barrel_top_half`;
  const gridHeight = tier.rows * 18;
  const scrollingPanel = {
    offset: tier.id === "iron" ? [0, -18] : [9, -18],
    size: tier.id === "iron" ? [162, 72] : [179, 72],
    "$scrolling_content|default": `${namespaceName}.custom_grid`
  };

  if (tier.id !== "iron") {
    scrollingPanel.$show_background = false;
    scrollingPanel.$scroll_view_port_offset = [0, 0];
    scrollingPanel.$scroll_view_port_offset_touch = [0, 0];
  }

  return {
    namespace: namespaceName,
    [panelName]: {
      type: "panel",
      controls: [
        {
          "container_gamepad_helpers@common.container_gamepad_helpers": {}
        },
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
            size: [tier.id === "netherite" ? 180 : 176, 186],
            layer: 1,
            controls: [
              {
                "common_panel@common.common_panel": {}
              },
              {
                chest_panel: {
                  type: "panel",
                  layer: 5,
                  controls: [
                    {
                      [`${topName}@${namespaceName}.${topName}`]: {}
                    },
                    {
                      "inventory_panel_bottom_half_with_label@common.inventory_panel_bottom_half_with_label": {}
                    },
                    {
                      "hotbar_grid@common.hotbar_grid_template": {}
                    },
                    {
                      "inventory_take_progress_icon_button@common.inventory_take_progress_icon_button": {}
                    },
                    {
                      "flying_item_renderer@common.flying_item_renderer": {
                        layer: 15
                      }
                    }
                  ]
                }
              },
              {
                "inventory_selected_icon_button@common.inventory_selected_icon_button": {}
              },
              {
                "gamepad_cursor@common.gamepad_cursor_button": {}
              }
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
        {
          "chest_label@chest.chest_label": {
            localize: true,
            text: `entity.${ns}:${tier.id}_barrel.name`
          }
        },
        {
          "scrolling_panel@common.scrolling_panel": scrollingPanel
        }
      ]
    },
    custom_grid: {
      type: "grid",
      size: [162, gridHeight],
      anchor_from: "top_left",
      anchor_to: "top_left",
      grid_dimensions: [9, tier.rows],
      grid_item_template: "chest.chest_grid_item",
      collection_name: "container_items"
    }
  };
}

function barrelModelJson() {
  return {
    format_version: "1.12.0",
    "minecraft:geometry": [
      {
        description: {
          identifier: "geometry.better_containers.barrel",
          texture_width: 16,
          texture_height: 16,
          visible_bounds_width: 2,
          visible_bounds_height: 2,
          visible_bounds_offset: [0, 1, 0]
        },
        bones: [
          {
            name: "barrel",
            pivot: [0, 8, 0],
            cubes: [
              {
                origin: [-8, 0, -8],
                size: [16, 16, 16],
                uv: [0, 0]
              }
            ]
          }
        ]
      }
    ]
  };
}

function barrelEntityModelJson() {
  return {
    format_version: "1.12.0",
    "minecraft:geometry": [
      {
        description: {
          identifier: "geometry.better_containers.barrel_entity",
          texture_width: 16,
          texture_height: 16,
          visible_bounds_width: 2,
          visible_bounds_height: 2,
          visible_bounds_offset: [0, 0.5, 0]
        },
        bones: [
          {
            name: "bone",
            pivot: [0, 4, 0],
            cubes: [
              {
                origin: [-8, -4, -8],
                size: [16, 16, 16],
                uv: [0, 0]
              }
            ]
          }
        ]
      }
    ]
  };
}

function barrelTitleCandidates(tier) {
  return [
    JSON.parse(`"${uiKeys[tier.id]}"`),
    `entity.${ns}:${tier.id}_barrel_entity.name`,
    `entity.${ns}:${tier.id}_barrel.name`,
    `${tier.label} Barrel`,
    `Barril de ${tier.es}`
  ];
}

function updateCraftingCatalog() {
  const path = join(bp, "item_catalog", "crafting_item_catalog.json");
  const catalog = readJson(path);
  const groups = catalog["minecraft:crafting_items_catalog"]?.categories?.[0]?.groups ?? [];
  const group = groups.find((entry) => entry.group_identifier?.name === `${ns}:itemGroup.name.ore_chests`) ?? groups[0];
  if (!group) return;

  group.items = uniqueBy(
    [
      ...group.items,
      ...tiers.map((tier) => `${ns}:${tier.id}_barrel`)
    ],
    (item) => item
  );

  writeJson(path, catalog);
}

function updateUiDefs() {
  const path = join(rp, "ui", "_ui_defs.json");
  const defs = readJson(path);
  defs.ui_defs = uniqueBy(
    [
      ...defs.ui_defs,
      ...tiers.map((tier) => `ui/ore_barrels/single_barrels/${tier.id}_barrel.json`)
    ],
    (item) => item
  );
  writeJson(path, defs);
}

function updateChestScreenRoutes() {
  const path = join(rp, "ui", "chest_screen.json");
  const screen = readJson(path);
  const variables = screen.small_chest_screen.modifications[0].value;
  const barrelRoutes = tiers.flatMap((tier) =>
    barrelTitleCandidates(tier).map((title) => ({
      requires: `($temp_container_title = '${title}')`,
      "$screen_content": `${tier.id}_barrel.small_${tier.id}_barrel_panel`,
      "$screen_bg_content": "common.screen_background"
    }))
  );

  screen.small_chest_screen.modifications[0].value = uniqueBy(
    [...variables, ...barrelRoutes],
    (entry) => `${entry.requires}:${entry.$screen_content}`
  );

  writeJson(path, screen);
}

function updateTerrainTextures() {
  const path = join(rp, "textures", "terrain_texture.json");
  const terrain = readJson(path);
  terrain.texture_data ??= {};
  terrain.texture_data.better_containers_vanilla_barrel = {
    textures: "textures/blocks/barrel_side"
  };
  writeJson(path, terrain);
}

function appendLangLines(filePath, lines) {
  const current = readFileSync(filePath, "utf8");
  const nextLines = [];
  for (const line of lines) {
    const key = line.split("=")[0];
    if (!current.includes(`${key}=`)) nextLines.push(line);
  }
  if (nextLines.length === 0) return;

  const separator = current.endsWith("\n") ? "" : "\n";
  writeFile(filePath, `${current}${separator}${nextLines.join("\n")}\n`);
}

function updateMainScript() {
  const path = join(bp, "scripts", "main.js");
  const barrelImport = `import "./blocks/custom_barrels.js";`;
  const current = readFileSync(path, "utf8");
  if (current.includes(barrelImport)) return;

  const separator = current.endsWith("\n") ? "" : "\n";
  writeFile(path, `${current}${separator}${barrelImport}\n`);
}

for (const tier of tiers) {
  writeJson(join(bp, "blocks", "barrels", `${tier.id}_barrel.json`), barrelBlockJson(tier));
  writeJson(join(bp, "entities", "barrels", `${tier.id}_barrel_entity.json`), barrelEntityJson(tier));
  writeJson(join(bp, "recipes", "barrels", `${tier.id}_barrel.json`), barrelRecipeJson(tier));
  writeJson(join(rp, "entity", "barrel", `${tier.id}_barrel_entity.json`), barrelClientEntityJson(tier));
  writeJson(join(rp, "ui", "ore_barrels", "single_barrels", `${tier.id}_barrel.json`), barrelUiPanel(tier));
}

writeJson(join(rp, "models", "blocks", "barrel.geo.json"), barrelModelJson());
writeJson(join(rp, "models", "entity", "barrel_entity.geo.json"), barrelEntityModelJson());
updateCraftingCatalog();
updateUiDefs();
updateChestScreenRoutes();
updateTerrainTextures();
updateMainScript();

appendLangLines(join(rp, "texts", "en_US.lang"), [
  ...tiers.flatMap((tier) => [
    `item.${ns}:${tier.id}_barrel=${tier.label} Barrel`,
    `tile.${ns}:${tier.id}_barrel.name=${tier.label} Barrel`,
    `entity.${ns}:${tier.id}_barrel.name=${tier.label} Barrel`,
    `entity.${ns}:${tier.id}_barrel_entity.name=${tier.label} Barrel`
  ])
]);

appendLangLines(join(rp, "texts", "es_MX.lang"), [
  ...tiers.flatMap((tier) => [
    `item.${ns}:${tier.id}_barrel=Barril de ${tier.es}`,
    `tile.${ns}:${tier.id}_barrel.name=Barril de ${tier.es}`,
    `entity.${ns}:${tier.id}_barrel.name=Barril de ${tier.es}`,
    `entity.${ns}:${tier.id}_barrel_entity.name=Barril de ${tier.es}`
  ])
]);

console.log("Generated Better Containers ore barrels.");
