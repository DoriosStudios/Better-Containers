import { system } from "@minecraft/server";
import { clearLayoutItem, ensureLayoutItem } from "./containerLayout.js";

// Only the first open and the last close should play the animation and sound.
const viewers = new Map();

function getPlayer(event) {
  const source = event.openSource ?? event.closeSource ?? event.source;
  const player = source?.entity ?? event.player;
  return player?.typeId === "minecraft:player" ? player : undefined;
}

function setOpened(entity, opened, sound) {
  if (entity.getProperty("better_containers:is_opened") === opened) return;
  entity.triggerEvent(opened ? "better_containers:open" : "better_containers:close");
  try {
    entity.dimension.playSound(sound, entity.location, { volume: 0.5 });
  } catch {}
}

export function forgetContainerOpenState(entity) {
  viewers.delete(entity.id);
}

export function hasSession(entity) {
  return viewers.has(entity.id);
}

// Opening swaps inventory component groups. Wait for siphoning to be disabled.
function prepareLayout(entity, session, attempts = 5) {
  system.run(() => {
    if (!entity.isValid || viewers.get(entity.id) !== session) return;
    if (!ensureLayoutItem(entity) && attempts > 1) prepareLayout(entity, session, attempts - 1);
  });
}

export function openSession(event, sound) {
  const { entity } = event;
  const player = getPlayer(event);
  const id = player?.id ?? event.playerId;
  let session = viewers.get(entity.id);
  if (!session) {
    session = { entity, players: new Set(), anonymous: 0 };
    viewers.set(entity.id, session);
    setOpened(entity, true, sound);
    prepareLayout(entity, session);
  }
  if (id) session.players.add(id);
  else session.anonymous++;
  return player;
}

// A disconnect may arrive without a corresponding container close.
export function leaveSessions(playerId, byEntity) {
  for (const session of viewers.values()) {
    if (!session.players.has(playerId)) continue;
    const { entity } = session;
    if (!entity.isValid) forgetContainerOpenState(entity);
    else closeSession({ entity, playerId }, byEntity.get(entity.typeId).config.closeSound);
  }
}

export function closeSession(event, sound) {
  const { entity } = event;
  const player = getPlayer(event);
  const id = player?.id ?? event.playerId;
  const session = viewers.get(entity.id);
  if (session) {
    if (id) session.players.delete(id);
    else if (session.anonymous > 0) session.anonymous--;
    else session.players.delete(session.players.values().next().value);
    if (session.players.size || session.anonymous) return player;
    viewers.delete(entity.id);
  }
  clearLayoutItem(entity);
  setOpened(entity, false, sound);
  return player;
}
