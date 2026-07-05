const openContainers = new Map();

function getEntityKey(entity) {
  try {
    return entity?.id;
  } catch {
    return undefined;
  }
}

function getPlayerKey(player) {
  try {
    return player?.id;
  } catch {
    return undefined;
  }
}

function getEventPlayerKey(event, player) {
  const playerId = getPlayerKey(player);
  if (playerId) return playerId;

  return typeof event?.playerId === "string" ? event.playerId : undefined;
}

export function getContainerEventPlayer(event) {
  const candidates = [
    event?.openSource,
    event?.closeSource,
    event?.source,
    event?.player,
    event?.playerId
  ];

  for (const candidate of candidates) {
    const entity = candidate?.entity ?? candidate;
    if (entity?.typeId === "minecraft:player") return entity;
  }

  return undefined;
}

function getViewerCount(record) {
  return record.playerIds.size + record.anonymousCount;
}

function getRecord(entity) {
  const key = getEntityKey(entity);
  if (!key) return undefined;

  let record = openContainers.get(key);
  if (!record) {
    record = {
      anonymousCount: 0,
      entity,
      playerIds: new Set()
    };
    openContainers.set(key, record);
  }

  return record;
}

function isEntityOpened(entity) {
  try {
    return entity.getProperty?.("better_containers:is_opened") === true;
  } catch {
    return false;
  }
}

function removeUnknownViewer(record) {
  const firstPlayerId = record.playerIds.values().next().value;
  if (firstPlayerId) {
    record.playerIds.delete(firstPlayerId);
    return;
  }

  if (record.anonymousCount > 0) record.anonymousCount--;
}

export function forgetContainerOpenState(entity) {
  const key = getEntityKey(entity);
  if (key) openContainers.delete(key);
}

export function handleContainerOpened(event, entity, onFirstOpen) {
  const player = getContainerEventPlayer(event);
  const playerId = getEventPlayerKey(event, player);
  const record = getRecord(entity);
  if (!record) return { firstOpen: false, player };

  const viewerCount = getViewerCount(record);
  if (playerId) record.playerIds.add(playerId);
  else record.anonymousCount++;

  const firstOpen = viewerCount === 0 && !isEntityOpened(entity);
  if (firstOpen) onFirstOpen?.(entity, event, player);

  return { firstOpen, player };
}

export function handleContainerClosed(event, entity, onLastClose) {
  const key = getEntityKey(entity);
  if (!key) return { lastClose: false, player: getContainerEventPlayer(event) };

  const player = getContainerEventPlayer(event);
  const playerId = getEventPlayerKey(event, player);
  const record = openContainers.get(key);

  if (!record) {
    const lastClose = isEntityOpened(entity);
    if (lastClose) onLastClose?.(entity, event, player);
    return { lastClose, player };
  }

  if (playerId) record.playerIds.delete(playerId);
  else removeUnknownViewer(record);

  const lastClose = getViewerCount(record) === 0;
  if (!lastClose) return { lastClose: false, player };

  openContainers.delete(key);
  if (isEntityOpened(entity)) onLastClose?.(entity, event, player);

  return { lastClose: true, player };
}
