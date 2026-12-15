import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

const scripts = "packs/BP/scripts/main.js";
const code = buildSync({
  entryPoints: [scripts], bundle: true, write: false, format: "cjs", external: ["@minecraft/server"]
}).outputFiles[0].text;

const sizes = { iron: 36, gold: 45, emerald: 54, diamond: 63, netherite: 81 };
const id = name => "better_containers:" + name;
const key = ({ x, y, z }) => [x, y, z].join(",");

function events() {
  return new Proxy({}, {
    get(target, name) {
      const callbacks = [];
      return target[name] ??= {
        subscribe(callback) { callbacks.push(callback); },
        emit(event) { for (const callback of callbacks) callback(event); }
      };
    }
  });
}

function fixture() {
  const handlers = new Map(), entities = new Set(), blocks = new Map();
  const jobs = [], drops = [], sounds = [], queries = [], warnings = [];
  const system = {
    beforeEvents: events(), run: fn => jobs.push(fn), runTimeout: fn => jobs.push(fn)
  };
  const world = { beforeEvents: events(), afterEvents: events() };
  runInNewContext(code, {
    console: { warn: message => warnings.push(message) },
    require(name) {
      assert.equal(name, "@minecraft/server");
      return { system, world };
    }
  });
  system.beforeEvents.startup.emit({ blockComponentRegistry: {
    registerCustomComponent(name, handler) {
      assert(!handlers.has(name));
      handlers.set(name, handler);
    }
  } });
  const tick = () => jobs.splice(0).forEach(callback => callback());
  let serial = 0;
  const dimension = {
    id: "minecraft:overworld",
    isChunkLoaded() { return true; },
    getBlock(location) { return blocks.get(key(location)); },
    getEntities({ type, tags = [], location, maxDistance }) {
      queries.push({ type, location, maxDistance });
      return [...entities].filter(e => (!type || e.typeId === type) && tags.every(t => e.tags.has(t)) &&
        (!location || Math.hypot(e.location.x - location.x, e.location.y - location.y, e.location.z - location.z) <= maxDistance));
    },
    spawnItem(item) { drops.push(item); },
    playSound(sound) { sounds.push(sound); },
    spawnEntity(typeId, location) {
      const material = typeId.split(":")[1].split("_")[0];
      const size = sizes[material] * (typeId.includes("_double_") ? 2 : 1);
      const items = Array(size);
      const container = {
        size, isValid: true, getItem: slot => items[slot],
        get emptySlotsCount() { return size - items.filter(Boolean).length; },
        firstItem() {
          const first = items.findIndex(Boolean);
          return first < 0 ? undefined : first;
        },
        setItem(slot, item) {
          assert(slot >= 0 && slot < size);
          items[slot] = item;
        }
      };
      const properties = new Map();
      const entity = {
        typeId, dimension, location, id: String(++serial), container, tags: new Set(),
        getComponent(name) { if (name === "inventory") return { container }; },
        teleport(location) { this.location = location; },
        getTags() { return [...this.tags]; },
        addTag(tag) { this.tags.add(tag); },
        removeTag(tag) { this.tags.delete(tag); },
        setProperty(name, value) { properties.set(name, value); },
        getProperty(name) { return properties.get(name); },
        triggerEvent(name) { properties.set(id("is_opened"), name === id("open")); },
        remove() {
          world.beforeEvents.entityRemove.emit({ removedEntity: this });
          entities.delete(this);
        }
      };
      entities.add(entity);
      jobs.push(() => {
        if (entities.has(entity)) world.afterEvents.entitySpawn.emit({ entity });
      });
      return entity;
    }
  };
  function place(kind, material, x, z, direction = "north") {
    const typeId = id(material + "_" + kind);
    const states = { "minecraft:cardinal_direction": direction };
    const block = {
      typeId, location: { x, y: 64, z }, dimension,
      permutation: {
        type: { id: typeId }, getState: name => states[name],
        withState(name, value) { states[name] = value; return this; }
      },
      setPermutation(permutation) { this.permutation = permutation; }
    };
    blocks.set(key(block.location), block);
    handlers.get(id(kind)).onPlace({ block, dimension });
    tick();
    return block;
  }
  function destroy(block) {
    const brokenBlockPermutation = block.permutation;
    blocks.delete(key(block.location));
    handlers.get(id("chest")).onPlayerBreak({ block, dimension, brokenBlockPermutation });
    tick();
  }
  function only() {
    assert.equal(entities.size, 1);
    return [...entities][0];
  }
  return { handlers, world, only, tick, place, destroy, jobs, drops, sounds, dimension, entities, queries, warnings };
}

test("both packs and the installed Script API agree on versions", () => {
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const bp = read("packs/BP/manifest.json"), rp = read("packs/RP/manifest.json");
  for (const [pack, other] of [[bp, rp], [rp, bp]]) {
    const dependency = pack.dependencies.find(d => d.uuid === other.header.uuid);
    assert.deepEqual(dependency.version, other.header.version);
    assert.deepEqual(pack.header.min_engine_version, other.header.min_engine_version);
  }
  assert.equal(bp.dependencies.find(d => d.module_name === "@minecraft/server").version,
    read("node_modules/@minecraft/server/package.json").version);
});

test("register all four families, with no idle jobs and only conditional Drawer ticks", () => {
  const { handlers, jobs } = fixture();
  assert.equal(handlers.size, 4);
  for (const kind of ["chest", "barrel", "shulker", "drawer"]) {
    const handler = handlers.get(id(kind));
    assert.equal(typeof handler.onPlace, "function");
    assert.equal(typeof handler.onPlayerBreak, "function");
    assert.equal(!!handler.onTick, kind === "drawer");
  }
  assert.equal(jobs.length, 0);
});

test("each half retains its own slots on placement, reload, open and split in both axes", () => {
  for (const [material, slots] of Object.entries(sizes)) {
    for (const [direction, dx, dz] of [["north", 1, 0], ["south", -1, 0], ["east", 0, 1], ["west", 0, -1]]) {
      for (const breakFirst of [false, true]) {
        const { place, destroy, only, world, drops, tick } = fixture();
        const first = place("chest", material, -1, -1, direction);
        const oldItem = { typeId: "minecraft:diamond", amount: 23, nameTag: "First" };
        const newItem = { typeId: "minecraft:emerald", amount: 3, nameTag: "Second" };
        only().container.setItem(slots - 1, oldItem);
        const second = place("chest", material, -1 + dx, -1 + dz, direction);
        const entity = only();
        assert.equal(entity.typeId, id(material + "_double_chest_entity"));
        assert.equal(entity.container.size, slots * 2);
        assert.equal(entity.nameTag, "§" + material[0] + "§d§c");
        entity.container.setItem(slots - 1, newItem);
        world.afterEvents.entityLoad.emit({ entity });
        world.afterEvents.entityContainerOpened.emit({ entity, playerId: "a" });
        world.afterEvents.entityContainerClosed.emit({ entity, playerId: "a" });
        destroy(breakFirst ? first : second);
        tick();
        assert.equal(only().container.size, slots);
        assert.equal(only().container.getItem(slots - 1), breakFirst ? newItem : oldItem);
        assert.deepEqual(drops, [breakFirst ? oldItem : newItem]);
      }
    }
  }
});

test("shared open and close sounds play once per session for all families", () => {
  for (const [kind, code] of [["barrel", "b"], ["shulker", "h"], ["chest", "c"]]) {
    const { place, only, world, sounds } = fixture();
    place(kind, "gold", 1, 2);
    const entity = only();
    assert.equal(entity.nameTag, "§g§s§" + code);
    for (const playerId of ["a", "b"]) world.afterEvents.entityContainerOpened.emit({ entity, playerId });
    assert.equal(sounds.length, 1);
    world.afterEvents.entityContainerClosed.emit({ entity, playerId: "b" });
    assert.equal(sounds.length, 1);
    world.afterEvents.entityContainerClosed.emit({ entity, playerId: "a" });
    assert.equal(sounds.length, 2);
  }
});

test("duplicate removal signals trigger just one restoration", () => {
  for (const kind of ["barrel", "shulker", "chest"]) {
    const { place, only, tick, world, drops, jobs } = fixture();
    place(kind, "iron", 3, 1);
    const entity = only();
    const stack = { typeId: "minecraft:iron_ingot", amount: 6 };
    entity.container.setItem(3, stack);
    world.afterEvents.entityDie.emit({ deadEntity: entity });
    entity.remove();
    assert.equal(jobs.length, 1);
    tick();
    tick();
    assert.notEqual(only(), entity);
    assert.equal(only().container.getItem(3), stack);
    assert.deepEqual(drops, []);
  }
});

test("a double chest waits for both chunks before restoring its inventory", () => {
  const { place, only, tick, jobs, drops } = fixture();
  const first = place("chest", "iron", 15, 0);
  place("chest", "iron", 16, 0);
  const pair = only();
  const stack = { typeId: "minecraft:diamond", amount: 13 };
  pair.container.setItem(65, stack);
  pair.remove();
  first.dimension.isChunkLoaded = position => position.x < 16;
  tick();
  assert.equal(jobs.length, 1);
  assert.deepEqual(drops, []);
  first.dimension.isChunkLoaded = () => true;
  tick();
  tick();
  assert.equal(only().typeId, id("iron_double_chest_entity"));
  assert.equal(only().container.getItem(65), stack);
  assert.equal(jobs.length, 0);
});

test("a failed join leaves both singles usable and the original items intact", () => {
  for (const failure of ["read", "write", "size", "missing"]) {
    const { place, only, dimension, entities, drops, tick, warnings } = fixture();
    const first = place("chest", "iron", 1, 0);
    const source = only();
    const items = [{ nameTag: "A" }, { nameTag: "B" }];
    source.container.setItem(0, items[0]);
    source.container.setItem(35, items[1]);
    const read = source.container.getItem;
    if (failure === "read") source.container.getItem = slot => {
      if (slot === 35) throw new Error("unavailable");
      return read(slot);
    };
    const spawn = dimension.spawnEntity;
    dimension.spawnEntity = (type, location) => {
      const entity = spawn(type, location);
      if (!type.includes("_double_")) return entity;
      if (failure === "size") entity.container.size--;
      if (failure === "missing") entity.getComponent = () => undefined;
      if (failure === "write") {
        const write = entity.container.setItem;
        entity.container.setItem = (slot, item) => {
          if (slot === 71) throw new Error("write interrupted");
          write(slot, item);
        };
      }
      return entity;
    };
    const second = place("chest", "iron", 2, 0);
    tick();
    assert.equal(warnings.length, 1);
    assert.equal(entities.size, 2);
    assert(entities.has(source));
    assert([...entities].every(entity => entity.typeId === id("iron_chest_entity")));
    for (const block of [first, second]) {
      assert.equal(block.permutation.getState(id("selection")), false);
    }
    assert.deepEqual([read(0), read(35)], items);
    assert.deepEqual(drops, []);
  }
});

test("partial split writes are discarded before retrying and only the broken half drops", () => {
  const { place, only, dimension, destroy, tick, drops, entities } = fixture();
  place("chest", "iron", 1, 1);
  const second = place("chest", "iron", 2, 1);
  const [broken, first, last] = [{ nameTag: "drop" }, { nameTag: "first" }, { nameTag: "last" }];
  const pair = only();
  pair.container.setItem(0, broken);
  pair.container.setItem(36, first);
  pair.container.setItem(71, last);
  const spawn = dimension.spawnEntity;
  dimension.spawnEntity = (type, location) => {
    const entity = spawn(type, location);
    const write = entity.container.setItem;
    entity.container.setItem = (slot, item) => {
      if (slot === 35) throw new Error("interrupted");
      write(slot, item);
    };
    return entity;
  };
  destroy(second);
  assert.equal(entities.size, 0);
  assert.deepEqual(drops, []);
  dimension.spawnEntity = spawn;
  tick();
  tick();
  assert.equal(only().container.getItem(0), first);
  assert.equal(only().container.getItem(35), last);
  assert.deepEqual(drops, [broken]);
});

test("a partial drop retries only the outstanding stacks", () => {
  const { place, only, destroy, dimension, drops, jobs, entities, tick } = fixture();
  const barrel = place("barrel", "iron", 1, 1);
  const stacks = [{ nameTag: "first" }, { nameTag: "second" }, { nameTag: "last" }];
  stacks.forEach((stack, index) => only().container.setItem(index, stack));
  const spawn = dimension.spawnItem;
  dimension.spawnItem = item => {
    if (item === stacks[1]) throw new Error("interrupted");
    spawn(item);
  };
  destroy(barrel);
  assert.deepEqual(drops, [stacks[0]]);
  dimension.spawnItem = spawn;
  tick();
  assert.deepEqual(drops, stacks);
  assert.equal(entities.size, 0);
  assert.equal(jobs.length, 0);
});

test("a replacement at the same position can finish a pending drop and start empty", () => {
  const { place, only, destroy, dimension, drops, jobs, tick } = fixture();
  const original = place("barrel", "gold", 4, 7);
  const item = { nameTag: "old barrel" };
  only().container.setItem(1, item);
  const spawn = dimension.spawnItem;
  dimension.spawnItem = () => { throw new Error("interrupted"); };
  destroy(original);
  for (let i = 0; i < 10; i++) tick();
  assert.equal(jobs.length, 0);
  dimension.spawnItem = spawn;
  place("barrel", "gold", 4, 7);
  assert.deepEqual(drops, [item]);
  assert.equal(only().container.emptySlotsCount, 45);
  assert.equal(jobs.length, 0);
});

test("natural chunk unload never opens an inventory or schedules recovery", () => {
  const { place, only, dimension, jobs, warnings, world } = fixture();
  place("chest", "netherite", 15, 2);
  place("chest", "netherite", 16, 2);
  const pair = only();
  let reads = 0;
  pair.getComponent = () => { reads++; };
  dimension.isChunkLoaded = () => false;
  world.beforeEvents.entityRemove.emit({ removedEntity: pair });
  assert.equal(reads, 0);
  assert.equal(jobs.length, 0);
  assert.deepEqual(warnings, []);
});

test("either half can resume an interrupted recovery after retries stop", () => {
  for (const side of [0, 1]) {
    const { place, only, dimension, jobs, drops, tick, handlers } = fixture();
    const blocks = [place("chest", "gold", 15, 1), place("chest", "gold", 16, 1)];
    const stack = { nameTag: "long unload" };
    only().container.setItem(89, stack);
    only().remove();
    dimension.isChunkLoaded = position => position.x < 16;
    for (let i = 0; i < 10; i++) tick();
    assert.equal(jobs.length, 0);
    dimension.isChunkLoaded = () => true;
    handlers.get(id("chest")).onPlayerInteract({ block: blocks[side], dimension });
    tick();
    assert.equal(only().container.getItem(89), stack);
    assert.equal(jobs.length, 0);
    assert.deepEqual(drops, []);
  }
});

test("delayed recovery preserves newer inventory contents", () => {
  for (const kind of ["barrel", "chest", "shulker"]) {
    const { place, only, tick, world, drops } = fixture();
    place(kind, "emerald", 5, 2);
    const entity = only();
    entity.container.setItem(1, { nameTag: "old" });
    world.beforeEvents.entityRemove.emit({ removedEntity: entity });
    const newer = { nameTag: "new" };
    entity.container.setItem(1, newer);
    tick();
    assert.equal(only().container.getItem(1), newer);
    assert.deepEqual(drops, []);
  }
});

test("entity lookups stay local and a sparse container avoids reading unused slots at either end", () => {
  const { place, only, destroy, queries, drops } = fixture();
  place("chest", "netherite", 1, 5);
  const single = only();
  const read = single.container.getItem;
  const slots = [];
  single.container.getItem = slot => { slots.push(slot); return read(slot); };
  const item = { nameTag: "only item" };
  single.container.setItem(31, item);
  const second = place("chest", "netherite", 2, 5);
  assert.deepEqual(slots, [31]);
  destroy(second);
  assert.equal(only().container.getItem(31), item);
  assert.deepEqual(drops, []);
  assert(queries.length > 0);
  assert(queries.every(query => query.type && query.location && query.maxDistance <= 1));
});
