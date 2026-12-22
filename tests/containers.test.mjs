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

class InvalidEntityError extends Error {}
class ItemStack {
  constructor(typeId, amount = 1) {
    this.typeId = typeId;
    this.amount = amount;
    this.props = new Map();
    this.isStackable = typeId.startsWith("minecraft:");
    this.lockMode = "none";
    this.maxAmount = 64;
  }
  getDynamicProperty(name) { return this.props.get(name); }
  setDynamicProperty(name, value) { this.props.set(name, value); }
  isStackableWith(other) { return this.typeId === other.typeId; }
  getRawLore() { return this.lore; }
  setLore(lines) { this.lore = lines; }
  clone() { return new ItemStack(this.typeId, this.amount); }
}

function fixture({ legacy = false } = {}) {
  const handlers = new Map(), entities = new Set(), blocks = new Map();
  const jobs = [], drops = [], sounds = [], queries = [], warnings = [];
  const players = [], intervals = [];
  const system = {
    runInterval(fn, ticks) { intervals.push({ fn, ticks }); },
    beforeEvents: events(), afterEvents: events(), run: fn => jobs.push(fn), runTimeout: fn => jobs.push(fn)
  };
  const world = { beforeEvents: events(), afterEvents: events(), getEntity: id => [...entities, ...players].find(e => e.id === id), getAllPlayers: () => players };
  runInNewContext(code, {
    console: { warn: message => warnings.push(message) },
    require(name) {
      assert.equal(name, "@minecraft/server");
      return { system, world, EquipmentSlot: { Mainhand: "Mainhand" }, StructureSaveMode: { World: "World" }, ItemStack, InvalidEntityError, ScriptEventSource: { Server: "Server" },
        GameMode: { Creative: "Creative", Spectator: "Spectator" }, ItemLockMode: { none: "none" }, Direction: { Up: "Up" } };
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
    getBlock({ x, y, z }) { return blocks.get([x,y,z].map(Math.floor).join(",")); },
    getEntities({ type, tags = [], location, maxDistance }) {
      queries.push({ type, location, maxDistance });
      return [...entities].filter(e => (!type || e.typeId === type) && tags.every(t => e.tags.has(t)) &&
        (!location || Math.hypot(e.location.x - location.x, e.location.y - location.y, e.location.z - location.z) <= maxDistance));
    },
    spawnItem(item) { drops.push(item); },
    playSound(sound) { sounds.push(sound); },
    spawnEntity(typeId, location) {
      const material = typeId.split(":")[1].split("_")[0];
      const size = sizes[material] * (typeId.includes("_double_") ? 2 : 1) + (legacy ? 0 : 1);
      const items = Array(size);
      const container = {
        size, isValid: true, getItem: slot => items[slot],
        get emptySlotsCount() { return size - items.filter(Boolean).length; },
        firstItem() {
          const first = items.findIndex(Boolean);
          return first < 0 ? undefined : first;
        },
        moveItem(from, to, target) {
          target.setItem(to, items[from]);
          items[from] = undefined;
        },
        setItem(slot, item) {
          assert(slot >= 0 && slot < size);
          items[slot] = item;
        }
      };
      const properties = new Map();
      const entity = {
        typeId, dimension, location, id: String(++serial), container, tags: new Set(),
        get isValid() { return entities.has(this); },
        getComponent(name) { if (name === "inventory") return { container, canBeSiphonedFrom: !properties.get(id("is_opened")) }; },
        teleport(location) { this.location = location; },
        getTags() { return [...this.tags]; },
        addTag(tag) { this.tags.add(tag); },
        removeTag(tag) { this.tags.delete(tag); },
        getDynamicProperty(name) { return properties.get(name); },
        setDynamicProperty(name, value) { properties.set(name, value); },
        setProperty(name, value) { properties.set(name, value); },
        getProperty(name) { return properties.get(name); },
        triggerEvent(name) {
          if (name.startsWith(id("selection_"))) properties.set(id("mining"), name === id("selection_empty"));
          else properties.set(id("is_opened"), name === id("open"));
        },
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
    const states = { "minecraft:cardinal_direction": direction, [id("hide_selection")]: false };
    const block = {
      typeId, location: { x, y: 64, z }, dimension,
      get isValid() { return blocks.get(key(this.location)) === this; },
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
  return { handlers, system, world, only, tick, place, destroy, jobs, drops, sounds, dimension, entities, queries, warnings,
    players, intervals, select: () => intervals[0].fn() };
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

test("register all four families with one shared selection interval and only conditional Drawer ticks", () => {
  const { handlers, jobs, intervals, select } = fixture();
  assert.deepEqual(intervals.map(job => job.ticks), [2]);
  select();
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
        assert.equal(entity.container.size, slots * 2 + 1);
        assert.equal(entity.nameTag, "§" + material[0] + "§d§c");
        entity.container.setItem(slots - 1, newItem);
        world.afterEvents.entityLoad.emit({ entity });
        world.afterEvents.entityContainerOpened.emit({ entity, playerId: "a" });
        world.afterEvents.entityContainerClosed.emit({ entity, playerId: "a" });
        destroy(breakFirst ? first : second);
        tick();
        assert.equal(only().container.size, slots + 1);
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
      if (failure === "size") entity.container.size -= 2; // 72 is a valid legacy inventory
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
  assert.equal(only().container.emptySlotsCount, sizes.gold + 1);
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

// Use the same split between block hits and entity hits as the engine.
// Once a block is hidden only its inventory entity is visible to the ray.
function viewer(id, block, entity) {
  return {
    id, entity, block, events: [], isSneaking: false, top: false, axis: "z",
    getHeadLocation() {
      const { x, y, z } = this.block.location;
      const head = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
      head[this.top ? "y" : this.axis] += this.top ? 3 : -3;
      return head;
    },
    getViewDirection() {
      return this.top ? { x: 0, y: -1, z: 0 } : { x: +(this.axis === "x"), y: 0, z: +(this.axis === "z") };
    },
    getBlockFromViewDirection() {
      if (!this.block || this.block.permutation.getState("better_containers:hide_selection")) return;
      const faceLocation = { x: 0.5, y: 0.5, z: 0.5 };
      const inset = this.block.typeId.endsWith("_chest") ? 1 / 32 : 0;
      faceLocation[this.top ? "y" : this.axis] = this.top ? 1 - 2 * inset : inset;
      return { block: this.block, faceLocation, face: this.top ? "Up" : "North" };
    },
    getEntitiesFromViewDirection() {
      return this.block && this.entity.isValid && !this.entity.getProperty("better_containers:mining")
        ? [{ entity: this.entity, distance: 2.5 + (this.block.typeId.endsWith("_chest") ? 1 / 32 : 0) }] : [];
    },
    setPropertyOverrideForEntity(entity, property, side) {
      assert.equal(entity, this.entity);
      assert.equal(property, "better_containers:outline");
      this.events.push(side);
    },
    removePropertyOverrideForEntity(entity, property) {
      assert.equal(property, "better_containers:outline");
      this.events.push("off");
    }
  };
}

test("selection reuses each player's outline, yields to mining and restores on leave and load", () => {
  for (const kind of ["chest", "barrel", "shulker"]) {
    const { place, only, players, select, world, queries } = fixture();
    const block = place(kind, "iron", 4, 3);
    const entity = only();
    const first = viewer("first", block, entity);
    const second = viewer("second", block, entity);
    const hidden = () => block.permutation.getState(id("hide_selection"));
    const mining = () => entity.getProperty(id("mining"));
    const count = queries.length;
    players.push(first);
    for (let i = 0; i < 20; i++) select();
    assert.equal(queries.length, count);
    assert.deepEqual(first.events, ["single"]);
    assert(hidden());
    assert(!mining());
    first.isSneaking = true;
    for (let i = 0; i < 10; i++) select();
    assert.equal(queries.length, count);
    assert(!hidden());
    assert(mining());
    assert.deepEqual(first.events, ["single", "off"]);
    players.push(second);
    select();
    assert(hidden());
    assert(!mining());
    assert.deepEqual(second.events, ["single"]);
    players.pop();
    world.afterEvents.playerLeave.emit({ playerId: "second" });
    select();
    assert(!hidden());
    assert(mining());
    first.block = undefined;
    select();
    assert(!mining());
    entity.triggerEvent(id("selection_empty"));
    block.setPermutation(block.permutation.withState(id("hide_selection"), true));
    world.afterEvents.entityLoad.emit({ entity });
    assert(!hidden());
    assert(!mining());
  }
});

test("double chest outlines follow physical halves, with fixed hitboxes and an accessible lid", () => {
  for (const [rotation, dx, dz, sideA, sideB] of [
    ["north", 1, 0, "west", "east"], ["south", -1, 0, "east", "west"],
    ["west", 0, 1, "north", "south"], ["east", 0, -1, "south", "north"]
  ]) {
    const { place, only, players, select } = fixture();
    const a = place("chest", "netherite", -1, -1, rotation);
    const b = place("chest", "netherite", -1 + dx, -1 + dz, rotation);
    const entity = only();
    const p = viewer("p", a, entity), q = viewer("q", b, entity);
    p.axis = q.axis = dz ? "x" : "z";
    players.push(p, q);
    select();
    select();
    assert.deepEqual(p.events, [sideA]);
    assert.deepEqual(q.events, [sideB]);
    assert.equal(entity.getProperty(id("mining")), undefined);
    p.top = true;
    select();
    select();
    assert.equal(a.permutation.getState(id("hide_selection")), false);
    assert.equal(b.permutation.getState(id("hide_selection")), true);
    assert.deepEqual(p.events, [sideA, "off"]);
    p.top = false;
    p.block = b;
    q.block = a;
    select();
    assert.equal(p.events.at(-1), sideB);
    assert.equal(q.events.at(-1), sideA);
    p.block = q.block = undefined;
    select();
    for (const block of [a, b]) assert.equal(block.permutation.getState(id("hide_selection")), false);
    assert.equal(only(), entity);
  }
});

test("double chest client offsets point toward the targeted half in every tier", () => {
  const read = file => JSON.parse(readFileSync("packs/RP/" + file, "utf8"));
  const animation = read("animations/outline.animation.json").animations["animation.better_containers.outline"];
  const [x, , z] = animation.bones.outline.position;
  const offsets = { west: [-8, 0], east: [8, 0], north: [0, -8], south: [0, 8] };
  for (const material of Object.keys(sizes)) {
    const client = read("entity/chest/" + material + "_double_chest_entity.json")["minecraft:client_entity"];
    // These two Molang assignments use only comparisons and ternaries shared with JS.
    const expressions = client.description.scripts.pre_animation.filter(line => /^v\.outline_[xz] =/.test(line));
    for (const [side, expected] of Object.entries(offsets)) {
      const q = { property: name => name === id("outline") ? side : undefined };
      const actual = runInNewContext(expressions.join("\n") + `\n[${x}, ${z}]`, { q, v: {} });
      assert.deepEqual([...actual], expected, material + " " + side);
    }
  }
});

test("selection assets cover all tiers without adding entities or changing inventory capacity", () => {
  const read = file => JSON.parse(readFileSync("packs/" + file, "utf8"));
  const outline = read("RP/models/entity/outline.geo.json")["minecraft:geometry"][0];
  const animation = read("RP/animations/outline.animation.json").animations["animation.better_containers.outline"];
  assert.equal(outline.bones.length, 13);
  for (const bone of outline.bones) assert(animation.bones[bone.name]);
  for (const [material, size] of Object.entries(sizes)) {
    for (const kind of ["barrel", "shulker", "chest", "double_chest"]) {
      const family = kind === "double_chest" ? "chest" : kind;
      const name = material + "_" + kind + "_entity.json";
      const block = read("BP/blocks/" + family + "s/" + material + "_" + family + ".json")["minecraft:block"];
      const bp = read("BP/entities/" + family + "s/" + name)["minecraft:entity"];
      const rp = read("RP/entity/" + family + "/" + name)["minecraft:client_entity"].description;
      const double = kind === "double_chest";
      assert.equal(block.description.states[id("hide_selection")][0], false);
      assert.equal(block.permutations.find(p => p.condition.includes(id("hide_selection"))).components["minecraft:selection_box"], false);
      assert.equal(bp.description.properties[id("outline")].client_sync, true);
      const capacity = size * (double ? 2 : 1);
      assert.equal(bp.components["minecraft:inventory"].inventory_size, capacity + 1);
      for (const state of ["open", "closed"]) {
        const inventory = bp.component_groups[id("layout_" + state + "_inventory")]["minecraft:inventory"];
        assert.equal(inventory.inventory_size, capacity + 1);
        assert.equal(inventory.can_be_siphoned_from, state === "closed");
      }
      assert.equal(rp.geometry.outline, outline.description.identifier);
      assert.equal(rp.render_controllers[1]["controller.render.better_containers.outline"], "v.outline");
      if (double) {
        assert(!bp.events[id("selection_empty")]);
        for (const axis of ["north_south", "west_east"]) {
          const boxes = bp.component_groups[id(axis)]["minecraft:custom_hit_test"].hitboxes;
          assert.equal(boxes.length, 2);
          for (const box of boxes) {
            assert.equal(box.width, 15 / 16);
            assert.equal(0.25 + box.pivot[1] - box.height / 2, 0);
            assert.equal(0.25 + box.pivot[1] + box.height / 2, 0.75);
          }
        }
      } else {
        assert(!bp.components["minecraft:custom_hit_test"]);
        assert.equal(bp.components["minecraft:collision_box"].height, block.components["minecraft:selection_box"].size[1] / 16);
        assert.equal(bp.component_groups[id("selection_empty")]["minecraft:collision_box"].height, 0);
      }
    }
  }
});

function toggle(f, entity) {
  const slot = entity.container.size - 1;
  const itemStack = entity.container.getItem(slot);
  entity.container.setItem(slot, undefined);
  const drop = {
    typeId: "minecraft:item", dimension: entity.dimension, location: entity.location, isValid: true,
    getComponent: () => ({ itemStack }),
    remove() { this.isValid = false; }
  };
  f.world.afterEvents.entitySpawn.emit({ entity: drop });
  assert.equal(drop.isValid, false);
  f.tick();
}

test("only the last viewer clears the layout, which survives joins, splits and recovery", () => {
  const f = fixture();
  const events = f.world.afterEvents;
  f.place("chest", "iron", 0, 0);
  let entity = f.only();
  const items = Array.from({ length: 36 }, (_, i) => ({ nameTag: String(i) }));
  items.forEach((item, i) => entity.container.setItem(i, item));
  for (const playerId of ["a", "b"]) events.entityContainerOpened.emit({ entity, playerId });
  f.tick();
  const marker = () => entity.container.getItem(entity.container.size - 1)?.typeId;
  assert.equal(marker(), id("container_layout_compact"));
  toggle(f, entity);
  events.entityContainerClosed.emit({ entity, playerId: "b" });
  assert.equal(marker(), id("container_layout_expanded"));
  events.entityContainerClosed.emit({ entity, playerId: "a" });
  assert.equal(marker(), undefined);
  const second = f.place("chest", "iron", 1, 0);
  entity = f.only();
  items.forEach((item, i) => {
    assert.equal(entity.container.getItem(i + 36), item);
    entity.container.setItem(i, item);
  });
  events.entityContainerOpened.emit({ entity, playerId: "a" });
  f.tick();
  assert.equal(marker(), id("container_layout_expanded"));
  f.destroy(second);
  assert.deepEqual(f.drops, items);
  entity = f.only();
  entity.remove();
  f.tick();
  entity = f.only();
  events.entityContainerOpened.emit({ entity, playerId: "b" });
  f.tick();
  assert.equal(marker(), id("container_layout_expanded"));
  toggle(f, entity);
  assert.equal(marker(), id("container_layout_compact"));
  items.forEach((item, i) => assert.equal(entity.container.getItem(i), item));
});

test("legacy final slots and real hopper overflow survive opening and breaking", () => {
  for (const legacy of [true, false]) {
    const f = fixture({ legacy });
    const block = f.place("barrel", "iron", 1, 0);
    const entity = f.only();
    const items = Array.from({ length: legacy ? 36 : 37 }, (_, i) => ({ nameTag: String(i) }));
    items.forEach((item, i) => entity.container.setItem(i, item));
    f.world.afterEvents.entityContainerOpened.emit({ entity, playerId: "a" });
    f.tick();
    items.forEach((item, i) => assert.equal(entity.container.getItem(i), item));
    f.destroy(block);
    assert.deepEqual(f.drops, items);
  }
});

test("a delayed inventory swap cannot insert a button into a closed or unloaded session", () => {
  const f = fixture();
  f.place("barrel", "iron", 1, 0);
  const entity = f.only();
  const events = f.world.afterEvents;
  const get = entity.getComponent;
  entity.getComponent = () => ({ container: entity.container, canBeSiphonedFrom: true });
  events.entityContainerOpened.emit({ entity, playerId: "a" });
  f.tick();
  assert.equal(entity.container.getItem(36), undefined);
  events.entityContainerClosed.emit({ entity, playerId: "a" });
  entity.getComponent = get;
  f.tick();
  assert.equal(entity.container.getItem(36), undefined);
  const item = { nameTag: "hopper" };
  entity.container.setItem(36, item);
  events.entityContainerOpened.emit({ entity, playerId: "b" });
  f.tick();
  assert.equal(entity.container.getItem(0), item);
  assert.equal(entity.container.getItem(36).typeId, id("container_layout_compact"));
  f.dimension.isChunkLoaded = () => false;
  f.world.beforeEvents.entityRemove.emit({ removedEntity: entity });
  events.entityLoad.emit({ entity });
  assert.equal(entity.container.getItem(36), undefined);
  assert.equal(entity.getProperty(id("is_opened")), false);
});

test("a full shulker round trip keeps storage and preference but excludes the temporary button", () => {
  const f = fixture();
  const block = f.place("shulker", "iron", 1, 0);
  const entity = f.only();
  const items = Array.from({ length: 36 }, (_, i) => new ItemStack("minecraft:diamond", i + 1));
  items.forEach((item, slot) => entity.container.setItem(slot, item));
  f.world.afterEvents.entityContainerOpened.emit({ entity, playerId: "a" });
  f.tick();
  toggle(f, entity);
  let saved;
  f.world.structureManager = {
    get() {},
    createFromWorld(key) {
      saved = {
        key, stacks: Array.from({ length: 37 }, (_, slot) => entity.container.getItem(slot)),
        opened: entity.getProperty(id("is_opened")), expanded: entity.getDynamicProperty(id("layout_expanded"))
      };
    },
    place(key, dimension, location) {
      assert.equal(key, saved.key);
      const restored = dimension.spawnEntity(entity.typeId, location);
      restored.setDynamicProperty(id("layout_expanded"), saved.expanded);
      saved.stacks.forEach((item, slot) => restored.container.setItem(slot, item));
    },
    delete() { return true; }
  };
  f.destroy(block);
  assert.deepEqual(saved.stacks, [...items, undefined]);
  assert.equal(saved.opened, false);
  assert.deepEqual(f.drops.map(item => item.typeId), [id("iron_shulker")]);
  const player = { getComponent: () => ({ getEquipment: () => f.drops[0] }) };
  f.handlers.get(id("shulker")).beforeOnPlayerPlace({ block, player, permutationToPlace: block.permutation });
  f.place("shulker", "iron", 1, 0);
  const placed = f.only();
  items.forEach((item, slot) => assert.equal(placed.container.getItem(slot), item));
  f.world.afterEvents.entityContainerOpened.emit({ entity: placed, playerId: "b" });
  f.tick();
  assert.equal(placed.container.getItem(36).typeId, id("container_layout_expanded"));
});

test("unrelated UI drops stay untouched and only InvalidEntityError is ignored", () => {
  const f = fixture();
  const emit = getComponent => f.world.afterEvents.entitySpawn.emit({
    entity: { isValid: true, typeId: "minecraft:item", getComponent }
  });
  emit(() => ({ itemStack: new ItemStack("utilitycraft:button") }));
  emit(() => { throw new InvalidEntityError(); });
  assert.throws(() => emit(() => { throw new Error("unexpected"); }), /unexpected/);
});

test("Distribution Pad respects remaining drawer space, reports batches and rolls back failed writes", () => {
  const { world, players, system, dimension } = fixture();
  const type = "minecraft:stone";
  let amount = 1020;
  const drawer = { typeId: id("drawer_entity"), getTags: () => ["bc:item_0:" + type], setProperty() {} };
  world.scoreboard = { getObjective: () => ({
    getScore: () => amount, addScore: (_, change) => amount += change
  }) };
  const origin = { x: 0, y: 64, z: 0 };
  dimension.getBlock = location => location.x === 0 ? { typeId: "utilitycraft:distribution_pad" }
    : { typeId: id("drawer"), dimension, location };
  dimension.getEntitiesAtBlockLocation = () => [drawer];
  let stack = new ItemStack(type, 10);
  const container = {
    size: 36, isValid: true, getItem: () => stack,
    setItem(slot, item) { assert.equal(slot, 9); stack = item; }
  };
  players.push({ typeId: "minecraft:player", id: "a", dimension, location: origin,
    getGameMode: () => "Survival", getComponent: () => ({ container }) });
  const results = [];
  system.sendScriptEvent = (event, data) => results.push([event, JSON.parse(data)]);
  const deposit = () => system.afterEvents.scriptEventReceive.emit({
    sourceType: "Server", id: id("distribution_pad_deposit"),
    message: JSON.stringify({ player: "a", origin, slots: [0, 9, 9], notice: 1, batch: 0,
      expected: { typeId: type, amount: 10 }, drawers: [[1, 0, 0]] })
  });
  deposit();
  assert.equal(amount, 1024);
  assert.equal(stack.amount, 6);
  assert.deepEqual(results, [["utilitycraft:distribution_pad_result", {
    notice: 1, playerId: "a", batch: 0, amounts: [{ type, amount: 4 }]
  }]]);
  amount = 900;
  container.setItem = () => { throw new Error("inventory unavailable"); };
  assert.throws(deposit, /inventory unavailable/);
  assert.equal(amount, 900);
  assert.equal(stack.amount, 6);
});

test("leaving a shared session only releases the button when the last viewer disconnects", () => {
  const f = fixture();
  f.place("barrel", "iron", 0, 0);
  const entity = f.only();
  const events = f.world.afterEvents;
  for (const playerId of ["a", "b"]) {
    events.entityContainerOpened.emit({ entity, openSource: { entity: { typeId: "minecraft:player", id: playerId } } });
  }
  f.tick();
  events.playerLeave.emit({ playerId: "a" });
  assert.equal(entity.container.getItem(36).typeId, id("container_layout_compact"));
  events.playerLeave.emit({ playerId: "b" });
  assert.equal(entity.container.getItem(36), undefined);
  assert.equal(entity.getComponent("inventory").canBeSiphonedFrom, true);
});

test("the 20 UI grids match usable capacity, titles and the dedicated control slot", () => {
  const read = file => JSON.parse(readFileSync("packs/RP/ui/" + file, "utf8"));
  const defs = read("_ui_defs.json").ui_defs;
  const selector = read("better_containers_panels.json").container_selector.controls;
  assert.equal(selector.length, 20);
  assert(!read("chest_screen.json").small_chest_screen);
  for (const [material, size] of Object.entries(sizes)) {
    for (const [family, suffix] of [["chest", "sc"], ["double_chest", "dc"], ["barrel", "sb"], ["shulker", "sh"]]) {
      const name = material + "_" + family;
      const file = defs.find(path => path.endsWith("/" + name + ".json"));
      const ui = read(file.slice(3));
      const panel = ui["small_" + name + "_panel@better_containers_layout.container_panel"];
      const capacity = family === "double_chest" ? size * 2 : size;
      assert.equal(panel.$layout_slot, capacity);
      assert.equal(!!panel.$expanded_button_by_inventory, panel.$expanded_window_size[1] > 222);
      for (const layout of ["scroll", "expanded"]) {
        const [cols, rows] = ui[layout + "_grid@better_containers_layout.item_grid"].grid_dimensions;
        assert.equal(cols * rows, capacity);
      }
      const marker = [material[0], ...suffix].map(c => "\u00a7" + c).join("");
      const match = selector.filter(entry => Object.values(entry)[0].ignored.includes(marker));
      assert.equal(match.length, 1);
      assert(Object.keys(match[0])[0].endsWith("@" + name + ".small_" + name + "_panel"));
    }
  }
});
