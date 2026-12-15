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

export function openSession(event, sound) {
  const { entity } = event;
  const player = getPlayer(event);
  const id = player?.id ?? event.playerId;
  let session = viewers.get(entity.id);
  if (!session) {
    session = { players: new Set(), anonymous: 0 };
    viewers.set(entity.id, session);
    setOpened(entity, true, sound);
  }
  if (id) session.players.add(id);
  else session.anonymous++;
  return player;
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
  setOpened(entity, false, sound);
  return player;
}
