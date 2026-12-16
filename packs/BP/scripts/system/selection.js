import { Direction, Player, system, world } from "@minecraft/server";
import { sameLocation } from "./container.js";

const OUTLINE = "better_containers:outline";
const HIDDEN = "better_containers:hide_selection";
const MINING = "better_containers:mining";
const REACH = 6;
const blockRay = { maxDistance: REACH, includePassableBlocks: true };
const entityRay = { ...blockRay, families: ["better_containers:tile_entity"] };

function setHidden(block, hidden) {
  const permutation = block.permutation;
  if (permutation.getState(HIDDEN) === !hidden) {
    block.setPermutation(permutation.withState(HIDDEN, hidden));
  }
}

function setMining(entity, mining) {
  if (entity.getProperty(MINING) !== mining) {
    entity.triggerEvent(mining ? "better_containers:selection_empty" : "better_containers:selection_full");
  }
}

// Both block permutations and entity component groups can survive a chunk unload.
export function resetSelection(handler, entity) {
  const double = entity.typeId === handler.config.doubleEntityId;
  if (!double) setMining(entity, false);
  const pair = double && handler.pair(entity);
  const locations = pair ? [pair.locationA, pair.locationB] : [handler.location(entity)];
  for (const location of locations) {
    if (!location || !entity.dimension.isChunkLoaded(location)) continue;
    const block = entity.dimension.getBlock(location);
    if (block?.typeId === handler.config.blockId) setHidden(block, false);
  }
}

// The entity ray sees the lower 12 pixels of a double chest. Intersect the
// original 15-pixel selection boxes to keep its lid and both halves accessible.
function chestHit(location, head, direction, limit) {
  let near = 0, far = limit;
  for (const axis of ["x", "y", "z"]) {
    const low = location[axis] + (axis === "y" ? 0 : 1 / 32) - head[axis];
    const high = low + 15 / 16;
    const delta = direction[axis];
    if (Math.abs(delta) < 1e-7) {
      if (low > 0 || high < 0) return;
      continue;
    }
    const a = low / delta, b = high / delta;
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return;
  }
  return near;
}

function doubleTarget(entity, handler, head, direction, limit, previous) {
  const pair = previous?.entity.id === entity.id ? previous.pair : handler.pair(entity);
  if (!pair) return;
  const { locationA: a, locationB: b } = pair;
  const first = chestHit(a, head, direction, limit) ?? Infinity;
  const second = chestHit(b, head, direction, limit) ?? Infinity;
  const distance = Math.min(first, second);
  if (distance === Infinity || head.y + direction.y * distance >= a.y + 0.75) return;
  const [location, other] = first < second ? [a, b] : [b, a];
  if (!entity.dimension.isChunkLoaded(location)) return;
  const block = entity.dimension.getBlock(location);
  if (block?.typeId !== handler.config.blockId) return;
  // Use world directions, independent of the order of the two inventory halves.
  const side = location.x === other.x
    ? (location.z < other.z ? "north" : "south")
    : (location.x < other.x ? "west" : "east");
  return { block, entity, side, pair };
}

function resolve(player, byBlock, byEntity, previous) {
  const hit = player.getBlockFromViewDirection(blockRay);
  const hits = player.getEntitiesFromViewDirection(entityRay);
  const handler = hit && byBlock.get(hit.block.typeId);
  if (!handler && !hits.length) return;

  const head = player.getHeadLocation();
  let limit = REACH;
  if (hit) {
    const { x, y, z } = hit.block.location;
    const face = hit.faceLocation;
    limit = Math.hypot(x + face.x - head.x, y + face.y - head.y, z + face.z - head.z) + 0.001;
  }
  let nearest;
  for (const candidate of hits) {
    if (candidate.distance <= limit && (!nearest || candidate.distance < nearest.distance)
        && byEntity.has(candidate.entity.typeId)) nearest = candidate;
  }

  // A hidden block disappears from the block ray. Its entity remains targetable.
  if (nearest) {
    const entity = nearest.entity;
    const owner = byEntity.get(entity.typeId);
    if (entity.typeId === owner.config.doubleEntityId) {
      return doubleTarget(entity, owner, head, player.getViewDirection(), limit, previous);
    }
    const block = entity.dimension.getBlock(entity.location);
    if (block?.typeId === owner.config.blockId) return { block, entity, side: "single" };
  }
  if (!handler) return;
  const { block } = hit;
  if (handler.config.doubleEntityId && block.permutation.getState("better_containers:selection")) {
    if (hit.face === Direction.Up || hit.faceLocation.y >= 0.75) return;
    const entity = handler.findDouble(block.dimension, block.location);
    if (entity) return doubleTarget(entity, handler, head, player.getViewDirection(), limit, previous);
    return;
  }
  // A sneaking player sees only the block. Reuse its owner while mining.
  if (previous?.entity.isValid && previous.entity.typeId === handler.config.entityId
      && previous.block.dimension.id === block.dimension.id
      && sameLocation(previous.block.location, block.location)) return previous;
  const entity = handler.find(block.dimension, block.location);
  if (entity) return { block, entity, side: "single" };
}

function apply(target, reset = false) {
  const { block, entity, side, standing } = target;
  if (!block.isValid) return;
  if (side === "single" && entity.isValid) setMining(entity, !reset && !standing);
  setHidden(block, !reset && standing);
}

export function initializeSelection(byBlock, byEntity) {
  const viewers = new Map();
  let active = new Map();

  system.runInterval(() => {
    const players = world.getAllPlayers();
    if (!players.length && !active.size) return;
    const next = new Map();
    for (const player of players) {
      const previous = viewers.get(player.id);
      try {
        const target = resolve(player, byBlock, byEntity, previous);
        const standing = target && !player.isSneaking;
        const sameEntity = previous?.entity.id === target?.entity.id;
        if (previous?.standing && (!standing || !sameEntity)) {
          if (previous.entity.isValid) player.removePropertyOverrideForEntity(previous.entity, OUTLINE);
        }
        if (!target) {
          if (previous) viewers.delete(player.id);
          continue;
        }
        let current = previous;
        if (!sameEntity || previous.side !== target.side || previous.standing !== standing) {
          if (standing) player.setPropertyOverrideForEntity(target.entity, OUTLINE, target.side);
          current = { ...target, standing };
          viewers.set(player.id, current);
        }
        // The visual is private. Physical selection is shared per block.
        const key = target.entity.id + ":" + target.side;
        if (standing || !next.has(key)) next.set(key, current);
      } catch { /* A target can unload between the ray and the override. */ }
    }
    for (const [key, target] of active) {
      if (!next.has(key)) {
        try { apply(target, true); } catch { /* Unloaded blocks reset on load. */ }
      }
    }
    for (const [key, target] of next) {
      if (active.get(key)?.standing === target.standing) continue;
      try { apply(target); } catch { next.delete(key); }
    }
    active = next;
  }, 2);

  world.afterEvents.playerLeave.subscribe(({ playerId }) => viewers.delete(playerId));
  world.afterEvents.entityHitEntity.subscribe(({ damagingEntity: player, hitEntity }) => {
    if (!(player instanceof Player)) return;
    const handler = byEntity.get(hitEntity.typeId);
    if (!handler) return;
    const hint = hitEntity.typeId === handler.config.doubleEntityId ? "top" : "sneak";
    player.onScreenDisplay.setActionBar({ translate: "better_containers.selection." + hint });
  });
}
