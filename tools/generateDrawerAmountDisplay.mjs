import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DISPLAY_POSITIONS = 6;
const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7;
const PIXEL_SIZE = 0.1875;
const GLYPH_ADVANCE = 1.1;
const FIRST_GLYPH_CENTER_X = -2.875;
const DISPLAY_CENTER_Y = 0.875;
const DISPLAY_Z = -8.2;

/**
 * Mojangles bitmap glyphs used by the Drawer amount display.
 *
 * Values match the entity property encoding:
 * 0-9 are decimal digits, 10 is '.', 11 is 'k', 12 is 'M', and 13 is 'B'.
 */
const MOJANGLES_GLYPHS = Object.freeze([
  [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", "#####"],
  [".###.", "#...#", "....#", "..##.", ".#...", "#...#", "#####"],
  [".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###."],
  ["...##", "..#.#", ".#..#", "#...#", "#####", "....#", "....#"],
  ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  ["#####", "#...#", "....#", "...#.", "..#..", "..#..", "..#.."],
  [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
  [".....", ".....", ".....", ".....", ".....", "#....", "#...."],
  ["#....", "#....", "#..#.", "#.#..", "##...", "#.#..", "#..#."],
  ["#...#", "##.##", "#.#.#", "#...#", "#...#", "#...#", "#...#"],
  ["####.", "#...#", "####.", "#...#", "#...#", "#...#", "####."]
]);

function round(value) {
  return Number(value.toFixed(6));
}

/**
 * Validates that every glyph is a complete 5x7 bitmap.
 *
 * @returns {void}
 */
function validateGlyphs() {
  for (const [value, rows] of MOJANGLES_GLYPHS.entries()) {
    if (rows.length !== GLYPH_HEIGHT) {
      throw new RangeError(`Glyph ${value} must contain ${GLYPH_HEIGHT} rows`);
    }
    for (const row of rows) {
      if (row.length !== GLYPH_WIDTH || /[^.#]/.test(row)) {
        throw new RangeError(`Glyph ${value} contains an invalid bitmap row`);
      }
    }
  }
}

/**
 * Merges adjacent active pixels into rectangular geometry planes.
 *
 * @param {ReadonlyArray<string>} rows Glyph bitmap.
 * @returns {Array<{column: number, row: number, width: number, height: number}>}
 */
function getGlyphRectangles(rows) {
  const used = Array.from(
    { length: GLYPH_HEIGHT },
    () => Array(GLYPH_WIDTH).fill(false)
  );
  const rectangles = [];

  for (let row = 0; row < GLYPH_HEIGHT; row++) {
    for (let column = 0; column < GLYPH_WIDTH; column++) {
      if (rows[row][column] !== "#" || used[row][column]) continue;

      let width = 1;
      while (
        column + width < GLYPH_WIDTH
        && rows[row][column + width] === "#"
        && !used[row][column + width]
      ) {
        width++;
      }

      let height = 1;
      while (row + height < GLYPH_HEIGHT) {
        let complete = true;
        for (let offset = 0; offset < width; offset++) {
          if (
            rows[row + height][column + offset] !== "#"
            || used[row + height][column + offset]
          ) {
            complete = false;
            break;
          }
        }
        if (!complete) break;
        height++;
      }

      for (let y = row; y < row + height; y++) {
        for (let x = column; x < column + width; x++) used[y][x] = true;
      }
      rectangles.push({ column, row, width, height });
    }
  }

  return rectangles;
}

/**
 * Creates one Mojangles glyph bone at a fixed display position.
 *
 * @param {number} position One-based display position.
 * @param {number} value Encoded character value.
 * @param {ReadonlyArray<string>} rows Glyph bitmap.
 * @returns {object} Bedrock geometry bone.
 */
function createGlyphBone(position, value, rows) {
  const centerX = FIRST_GLYPH_CENTER_X + (position - 1) * GLYPH_ADVANCE;
  const left = centerX - (GLYPH_WIDTH * PIXEL_SIZE) / 2;
  const bottom = DISPLAY_CENTER_Y - (GLYPH_HEIGHT * PIXEL_SIZE) / 2;

  const cubes = getGlyphRectangles(rows).map(({ column, row, width, height }) => ({
    origin: [
      round(left + column * PIXEL_SIZE),
      round(bottom + (GLYPH_HEIGHT - row - height) * PIXEL_SIZE),
      DISPLAY_Z
    ],
    size: [
      round(width * PIXEL_SIZE),
      round(height * PIXEL_SIZE),
      0
    ],
    uv: {
      north: {
        uv: [0, 0],
        uv_size: [1, 1]
      }
    }
  }));

  return {
    name: `amount_${position}_${value}`,
    parent: "amountDisplayRoot",
    pivot: [0, 0, 0],
    cubes
  };
}

function createGeometry() {
  const bones = [
    {
      name: "amountDisplayRoot",
      pivot: [0, 0, 0]
    }
  ];

  for (let position = 1; position <= DISPLAY_POSITIONS; position++) {
    for (const [value, rows] of MOJANGLES_GLYPHS.entries()) {
      bones.push(createGlyphBone(position, value, rows));
    }
  }

  return {
    format_version: "1.12.0",
    "minecraft:geometry": [
      {
        description: {
          identifier: "geometry.better_containers.drawer_amount_display",
          texture_width: 16,
          texture_height: 16,
          visible_bounds_width: 2,
          visible_bounds_height: 2,
          visible_bounds_offset: [0, 0.5, 0]
        },
        bones
      }
    ]
  };
}

function createRenderController() {
  const partVisibility = {};
  for (let position = 1; position <= DISPLAY_POSITIONS; position++) {
    for (let value = 0; value < MOJANGLES_GLYPHS.length; value++) {
      partVisibility[`amount_${position}_${value}`] = `v.amount_digit_${position} == ${value}`;
    }
  }

  return {
    format_version: "1.8.0",
    render_controllers: {
      "controller.render.better_containers.drawer_amount_display": {
        geometry: "Geometry.amount",
        materials: [
          {
            "*": "Material.amount"
          }
        ],
        textures: [
          "Texture.amount"
        ],
        overlay_color: {
          r: 1,
          g: 1,
          b: 1,
          a: 1
        },
        light_color_multiplier: 1,
        ignore_lighting: true,
        part_visibility: [partVisibility]
      }
    }
  };
}

async function writeJson(relativePath, value, indentation) {
  const target = new URL(relativePath, import.meta.url);
  await mkdir(dirname(fileURLToPath(target)), { recursive: true });
  await writeFile(target, `${JSON.stringify(value, null, indentation)}\n`, "utf8");
}

validateGlyphs();
await writeJson(
  "../packs/RP/models/entity/drawerAmountDisplay.geo.json",
  createGeometry()
);
await writeJson(
  "../packs/RP/render_controllers/drawerAmountDisplay.renderControllers.json",
  createRenderController(),
  2
);
