# Better Containers v1.0.1

This update adds seven Drawer tiers for bulk storage, improves container selection, and fixes how Double Chests keep track of each half's contents.

> [!IMPORTANT]
> Better Containers now requires Minecraft Bedrock 26.70 or later.

## BLOCKS

- Sneak to mine **Chests**, **Barrels**, and **Shulker Boxes**. Aim at the lid or upper edge to mine one half of a **Double Chest**.
- Added **Drawers** in base, Copper, Iron, Gold, Emerald, Diamond, and Netherite tiers.
    - Each tier holds one item type, with capacities of 16, 32, 64, 256, 1,024, 4,096, and 16,384 stacks respectively.
    - Interact with the front to insert matching items. Interact twice to store all matching stacks from your inventory.
    - Hit the front to take one item or sneak and hit it to take a stack.
    - Drawers reject items with lore and items that stack to one, except buckets.
    - Hoppers pointing into a Drawer can insert items. A hopper underneath can extract them.
    - Breaking and placing a Drawer preserves its stored item type and quantity.
    - Drawers face the player when placed and break faster with an axe. Their base mining time is three seconds.

## RECIPES

- Added crafting recipes for all seven **Drawer** tiers. The base recipe uses sticks, and each higher tier upgrades the previous one.

## UI/UX

- Each player sees a selection outline around the container or individual chest half they are targeting.
- Hitting a container displays a mining hint in English or Mexican Spanish.
- **Drawers**
    - The front displays the stored item and quantity using compact numbers for large amounts.
    - Item previews use flat or block models according to the stored item.
    - The action bar shows the stored amount and capacity, with English and Mexican Spanish translations.
    - Picked-up Drawers list their contents and quantity in the item description.

## BUG FIXES

- **Double Chests**
    - Fixed items dropping from the surviving half when the order of the blocks differed from the order of their inventory slots.
    - Fixed an interrupted merge clearing the original chests before all items had transferred.
- Fixed delayed recovery overwriting newer items in Chests, Barrels, and Shulker Boxes.
- Fixed interrupted item drops skipping the remaining stacks when a container broke.

## TECHNICAL CHANGES

- Updated `@minecraft/server` from 2.7.0 to 2.12.0.
- Container lookups now search within one block. Normal chunk unloads skip inventory snapshots and recovery timers.
- Drawers check connected hoppers every eight ticks and stop checking when the last connection is removed.
- Drawer transfers use additive scoreboard updates so simultaneous operations preserve the stored total.

Contributors: @Kauziin, @Milo504

# Better Containers v1.0.0

The first release of Better Containers adds new high-capacity storage options for Minecraft Bedrock Edition.

## Features

- Added Iron, Gold, Emerald, Diamond, and Netherite storage tiers.
- Added 15 containers across Chests, Barrels, and portable Shulkers.
- Storage capacity increases by tier, reaching 81 slots or 162 slots for Double Chests.
- Added connecting Double Chests with shared inventories.
- Custom Shulkers preserve their contents when broken and show an item preview in their lore.
- Added custom interfaces with Scroll UI and Expanded UI subpacks.
- Added progressive survival recipes and creative inventory categories.
- Added custom models, textures, animations, and sounds.
- Added inventory recovery and overflow protection to prevent item loss.
- Added English and Mexican Spanish localization.

## Compatibility

- Compatible with all Dorios Studios addons and usable as a standalone pack.
- Requires Minecraft Bedrock 1.21.90 or newer.
