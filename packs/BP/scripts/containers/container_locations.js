import { CHEST_BLOCK_IDS } from "./chest_definitions.js";

export function getSingleChestTag(type, location) {
  return `chest_${type}_at_${location.x}_${location.y}_${location.z}`;
}

export function getDoubleChestTag(type, locationA, locationB) {
  return `chest_${type}_double_at_${locationA.x}_${locationA.y}_${locationA.z}_and_${locationB.x}_${locationB.y}_${locationB.z}`;
}

export function getDoubleChestPartTag(type, location) {
  return `chest_${type}_double_part_at_${location.x}_${location.y}_${location.z}`;
}

export function parseLocationKey(value) {
  const [x, y, z] = value.split("_").map(Number);
  if (![x, y, z].every(Number.isFinite)) return undefined;
  return { x, y, z };
}

export function parseSingleChestTag(type, tag) {
  const prefix = `chest_${type}_at_`;
  if (!tag.startsWith(prefix)) return undefined;
  return parseLocationKey(tag.slice(prefix.length));
}

export function parseDoubleChestTag(type, tag) {
  const prefix = `chest_${type}_double_at_`;
  if (!tag.startsWith(prefix)) return undefined;

  const [first, second] = tag.slice(prefix.length).split("_and_");
  if (!first || !second) return undefined;

  const locationA = parseLocationKey(first);
  const locationB = parseLocationKey(second);
  if (!locationA || !locationB) return undefined;

  return { locationA, locationB };
}

export function locationsEqual(a, b) {
  return a?.x === b?.x && a?.y === b?.y && a?.z === b?.z;
}

export function locationsClose(a, b, epsilon = 0.01) {
  return (
    Math.abs((a?.x ?? 0) - (b?.x ?? 0)) <= epsilon &&
    Math.abs((a?.y ?? 0) - (b?.y ?? 0)) <= epsilon &&
    Math.abs((a?.z ?? 0) - (b?.z ?? 0)) <= epsilon
  );
}

export function getRotation(block) {
  return (
    block.permutation.getState?.("minecraft:facing_direction") ??
    block.permutation.getState?.("minecraft:cardinal_direction") ??
    "south"
  );
}

export function getDoubleSideDirections(rotation) {
  return rotation === "north" || rotation === "south"
    ? [{ dx: 1, dz: 0 }, { dx: -1, dz: 0 }]
    : [{ dx: 0, dz: 1 }, { dx: 0, dz: -1 }];
}

export function getDoubleBlockPositions(entity) {
  const { x, y, z } = entity.location;
  const rotation = entity.getProperty?.("better_containers:rotation");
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

export function setSelectionForBlocks(dimension, positions, value) {
  for (const position of positions) {
    try {
      const block = dimension.getBlock(position);
      if (!block || !CHEST_BLOCK_IDS.has(block.typeId)) continue;
      if (block.permutation.getState?.("better_containers:selection") === value) continue;
      block.setPermutation(block.permutation.withState("better_containers:selection", value));
    } catch {}
  }
}

export function getCenteredSingleEntityLocation(location) {
  return {
    x: location.x + 0.5,
    y: location.y + 0.25,
    z: location.z + 0.5
  };
}

export function getCenteredDoubleEntityLocation(locationA, locationB) {
  return {
    x: (locationA.x + locationB.x) / 2 + 0.5,
    y: locationA.y + 0.25,
    z: (locationA.z + locationB.z) / 2 + 0.5
  };
}

export function getDoubleChestOrientationEvent(rotation) {
  return rotation === "north" || rotation === "south"
    ? "better_containers:north_south"
    : "better_containers:west_east";
}
