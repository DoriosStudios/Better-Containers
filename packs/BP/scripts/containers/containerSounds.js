export function playContainerSound(entity, soundId) {
  try {
    entity.dimension.playSound(soundId, entity.location, {volume: 0.5});
  } catch {}
}
