import { parseLocation } from "./container.js";

export function getDoubleChestTag(type, locationA, locationB) {
  return `chest_${type}_double_at_${locationA.x}_${locationA.y}_${locationA.z}_and_${locationB.x}_${locationB.y}_${locationB.z}`;
}

export function getDoubleChestPartTag(type, location) {
  return `chest_${type}_double_part_at_${location.x}_${location.y}_${location.z}`;
}

export function parseDoubleChestTag(type, tag) {
  const prefix = `chest_${type}_double_at_`;
  if (!tag.startsWith(prefix)) return undefined;

  const [first, second] = tag.slice(prefix.length).split("_and_");
  if (!first || !second) return undefined;

  const locationA = parseLocation(first);
  const locationB = parseLocation(second);
  if (!locationA || !locationB) return undefined;

  return { locationA, locationB };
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
