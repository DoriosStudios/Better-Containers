# Better Containers v1.0.1

## ADDED

- Added Drawer, Copper Drawer, Iron Drawer, Gold Drawer, Emerald Drawer, Diamond Drawer, and Netherite Drawer blocks.
- Added cardinal placement for every Drawer.
- Added centered Drawer entities that display the assigned item and are created and removed with their blocks.
- Added direct Drawer insertion for matching items, including stored amount and capacity feedback.
- Added dedicated Drawer display profiles for flat items and blocks, including flat rendering overrides for plant-like and utility blocks.
- Added automatic flat-item display detection for identifiers containing `seed`.
- Added a six-position Drawer amount display with compact decimal, `k`, `M`, and future-ready `B` symbols.
- Added front-face Drawer extraction: hit normally for one item or while sneaking for one full stack.
- Added double-interact insertion to store every matching, lore-free stack from the player's inventory.
- Added lightweight hopper automation for Drawers, with event-driven connection discovery, persistent entity-side connection caches, and conditional eight-tick processing.
- Added persistent Drawer item records that preserve exact stored types and amounts when a Drawer is broken and placed again.
- Added direct crafting recipes for all seven Drawer tiers.

## CHANGED

- The base Drawer recipe now uses sticks, while every higher tier upgrades the previous Drawer without conflicting with Chest recipes.
- Replaced the Drawer's compact 3x5 amount characters with exact 5x7 Mojangles glyphs for digits and abbreviated units.
- Drawer action-bar messages now use localized item names with English and Mexican Spanish translations.

- Drawers now reject items with a maximum stack size of one, except bucket items.
- Drawers now reject item stacks with lore because their custom text cannot be preserved by type-based storage.
- Drawers now take three seconds to destroy and are mined faster with axes.
- Drawer interactions now only respond from the front face, matching hit extraction.
- Drawer drops are now fully script-owned, use localized content lore with an invisible one-use record ID, and restore their public tags and scores when placed.
- Drawer item lore now labels and resets the formatting of its localized item and amount lines.

- Updated the Drawer display hierarchy and profiles with Better Containers-specific scaling and alignment.

## FIXED

- Added the dormant base tick configuration required by Bedrock for the Drawer's conditional hopper tick component.
- Changed Drawer insertions and extractions to use additive scoreboard updates, preventing simultaneous transactions from overwriting each other.

- Lowered the Drawer amount display by two pixels.

- Added an invisible default Drawer display state to prevent one-tick bind-pose flashes when assigning an item.
- Drawer entities now use direct scripted removal plus a five-second delayed despawn fallback, avoiding delayed vanilla-drop cleanup races.

- Fixed Drawer display animation aliases so hidden, item, and block profiles resolve correctly in Bedrock.
- Corrected Drawer inventory models so their front face is shown without changing placed-block orientation.

- Corrected the Drawer item display geometry and orientation so stored items render flat against the front face.

- Corrected Drawer orientation so the front faces the player.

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
