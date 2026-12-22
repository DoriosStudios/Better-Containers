import { initializeDistributionPad } from "./distributionPad.js";
import { world } from "@minecraft/server";
import { DRAWER_BLOCK_IDS, ensureDrawerEntity, isDrawerFrontFace } from "./entities.js";
import { HOPPER_BLOCK_ID, handleDrawerHopperTick, registerPlacedHopper } from "./hoppers.js";
import { handleDrawerInteraction, handleDrawerHit, forgetDrawerInteraction } from "./interactions.js";
import { rememberDrawerPlacement, handleDrawerPlace, handleDrawerBreak } from "./placement.js";

export function registerDrawerComponent(registry) {
  registry.registerCustomComponent("better_containers:drawer", {
    beforeOnPlayerPlace: rememberDrawerPlacement,
    onPlace({ block }) { handleDrawerPlace(block); },
    onTick({ block }) { handleDrawerHopperTick(block); },
    onPlayerBreak: handleDrawerBreak,
    onPlayerInteract({ block, player, face }) {
      if (player && isDrawerFrontFace(block, face)) handleDrawerInteraction(block, player);
    }
  });
}

export function initializeDrawers() {
  initializeDistributionPad();
  world.afterEvents.playerPlaceBlock.subscribe(({ block }) => {
    if (block.typeId === HOPPER_BLOCK_ID) registerPlacedHopper(block);
    else ensureDrawerEntity(block);
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => forgetDrawerInteraction(playerId));
  world.afterEvents.entityHitBlock.subscribe(({ blockFace, damagingEntity, hitBlock }) => {
    if (damagingEntity.typeId !== "minecraft:player" || !DRAWER_BLOCK_IDS.has(hitBlock.typeId)) return;
    if (isDrawerFrontFace(hitBlock, blockFace)) handleDrawerHit(hitBlock, damagingEntity);
  });
  world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
    handleDrawerBreak({ block, dimension, brokenBlockPermutation: explodedBlockPermutation });
  });
}
