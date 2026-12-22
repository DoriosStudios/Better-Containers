import { system, world } from "@minecraft/server";
import { MATERIALS, CHEST, BARREL, SHULKER, SHULKERS, definition } from "./config.js";
import { initializeLayout, resetLayout } from "./containerLayout.js";
import { hasSession, leaveSessions } from "./sessions.js";
import { Barrel } from "./container.js";
import { Chest } from "./chests.js";
import { Shulker } from "./shulkers/index.js";
import { handleShulkerInventoryChange } from "./shulkers/nesting.js";
import { recovery } from "./recovery.js";
import { initializeSelection, resetSelection } from "./selection.js";
import { initializeDrawers, registerDrawerComponent } from "./drawers/index.js";

const byBlock = new Map();
const byEntity = new Map();

function register(handler) {
  const { blockId, entityId, doubleEntityId } = handler.config;
  byBlock.set(blockId, handler);
  byEntity.set(entityId, handler);
  if (doubleEntityId) byEntity.set(doubleEntityId, handler);
}

for (const material of Object.keys(MATERIALS)) {
  register(new Chest(definition(CHEST, material)));
  register(new Barrel(definition(BARREL, material)));
  register(new Shulker(SHULKERS[material]));
}

function handleBreak(block, dimension, permutation, player) {
  const id = permutation?.type?.id ?? permutation?.typeId ?? block.typeId;
  const handler = byBlock.get(id);
  if (handler && !recovery.resume(handler, dimension, block.location)) {
    handler.breakBlock(block, dimension, player);
  }
}

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  for (const family of [CHEST, BARREL, SHULKER]) {
    const component = {
      onPlace({ block, dimension }) {
        const handler = byBlock.get(block.typeId);
        if (handler && !recovery.resume(handler, dimension, block.location)) {
          handler.place(block, dimension);
        }
      },
      onPlayerInteract({ block, dimension }) {
        const handler = byBlock.get(block.typeId);
        if (!handler || recovery.resume(handler, dimension, block.location)) return;
        if (handler instanceof Barrel) handler.ensure(block);
      },
      onPlayerBreak({ block, dimension, brokenBlockPermutation, player }) {
        handleBreak(block, dimension, brokenBlockPermutation, player);
      }
    };
    if (family === SHULKER) {
      component.beforeOnPlayerPlace = event => {
        const permutation = event.permutationToPlace;
        byBlock.get(permutation.type?.id ?? permutation.typeId)?.beforePlace(event);
      };
    }
    blockComponentRegistry.registerCustomComponent("better_containers:" + family.kind, component);
  }
  registerDrawerComponent(blockComponentRegistry);
});

function normalize({ entity }) {
  if (!entity.isValid) return;
  const handler = byEntity.get(entity.typeId);
  if (!handler) return;
  handler.normalize(entity);
  resetSelection(handler, entity);
}

function capture(entity) {
  const handler = byEntity.get(entity.typeId);
  if (handler) recovery.capture(handler, entity);
}

world.afterEvents.entityLoad.subscribe(event => {
  normalize(event);
  const { entity } = event;
  if (entity.isValid && byEntity.has(entity.typeId) && !hasSession(entity)) resetLayout(entity);
});
world.afterEvents.entitySpawn.subscribe(normalize);
world.afterEvents.entityDie.subscribe(({ deadEntity }) => capture(deadEntity), { entityTypes: [...byEntity.keys()] });
world.beforeEvents.entityRemove.subscribe(({ removedEntity }) => capture(removedEntity));
world.afterEvents.playerLeave.subscribe(({ playerId }) => leaveSessions(playerId, byEntity));
world.afterEvents.entityContainerOpened.subscribe(event => byEntity.get(event.entity?.typeId)?.open(event));
world.afterEvents.entityContainerClosed.subscribe(event => byEntity.get(event.entity?.typeId)?.close(event));
world.afterEvents.blockExplode.subscribe(({ block, dimension, explodedBlockPermutation }) => {
  handleBreak(block, dimension, explodedBlockPermutation);
});
world.afterEvents.playerInventoryItemChange.subscribe(handleShulkerInventoryChange);
initializeSelection(byBlock, byEntity);
initializeLayout(byEntity, hasSession);
initializeDrawers();
