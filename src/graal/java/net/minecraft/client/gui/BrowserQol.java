package net.minecraft.client.gui;

import com.google.common.collect.Ordering;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import net.minecraft.ChatFormatting;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.inventory.tooltip.ClientTooltipComponent;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.component.DataComponents;
import net.minecraft.network.chat.Component;
import net.minecraft.world.effect.MobEffectInstance;
import net.minecraft.world.effect.MobEffectUtil;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.ContainerInput;
import net.minecraft.world.inventory.tooltip.TooltipComponent;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.TooltipFlag;
import net.minecraft.world.item.component.ItemContainerContents;

/**
 * Small QOL features (MC-Web mods, own code):
 * <ul>
 * <li>Status effect timers on the HUD icons (like magicus' Status Effect Timer).</li>
 * <li>Durability in every damageable item's tooltip, without F3+H.</li>
 * <li>Hotbar refill: when the held stack runs out (last block placed, last
 * food eaten, tool broken) the same item moves in from the main inventory.</li>
 * <li>Death coordinates in chat (the minimap marks the spot too).</li>
 * <li>Shulker box preview: the contents as a slot grid in the tooltip
 * (like ShulkerBoxTooltip), instead of vanilla's five text lines.</li>
 * </ul>
 *
 * <p>It also routes the hooks the mods share: {@code Hud}'s status-effect
 * call comes through {@link #extractEffects} (minimap first, then vanilla's
 * icons, then the timers), and the tooltip-image hooks dispatch here for both
 * the shulker preview and AppleSkin's food row.</p>
 */
public final class BrowserQol {
    private static final int REFILL_DELAY = 2;

    // Hotbar refill: the held stack as it was last tick.
    private static int lastSelected = -1;
    private static ItemStack lastStack = ItemStack.EMPTY;
    private static ItemStack lastRef = ItemStack.EMPTY;
    private static int lastCount;
    private static ItemStack pendingItem = ItemStack.EMPTY;
    private static int pendingSlot = -1;
    private static int pendingDelay;

    private static boolean wasDead;

    private BrowserQol() {
    }

    // ---- Tick -------------------------------------------------------------------

    public static void tick(final Minecraft minecraft) {
        LocalPlayer player = minecraft.player;
        if (player == null || minecraft.gameMode == null) {
            lastSelected = -1;
            pendingSlot = -1;
            wasDead = false;
            return;
        }
        boolean dead = player.isDeadOrDying();
        if (dead && !wasDead && BrowserMods.QOL_DEATH_COORDS.get()) {
            BlockPos pos = player.blockPosition();
            minecraft.gui.hud.getChat().addClientSystemMessage(Component.translatable("mcweb.qol.death_coords",
                    pos.getX(), pos.getY(), pos.getZ(), minecraft.level.dimension().identifier().toString()).withStyle(ChatFormatting.GRAY));
        }
        wasDead = dead;
        refillTick(minecraft, player);
    }

    private static void refillTick(final Minecraft minecraft, final LocalPlayer player) {
        Inventory inventory = player.getInventory();
        int selected = inventory.getSelectedSlot();
        ItemStack now = inventory.getItem(selected);
        if (pendingSlot >= 0) {
            if (pendingSlot != selected || !now.isEmpty() || minecraft.gui.screen() != null) {
                pendingSlot = -1;
            } else if (--pendingDelay <= 0) {
                int from = findRefill(inventory, pendingItem);
                if (from >= 0) {
                    // Main inventory slot i is menu slot i in the player's own menu; SWAP with hotbar button = selected.
                    minecraft.gameMode.handleContainerInput(player.inventoryMenu.containerId, from, selected, ContainerInput.SWAP, player);
                }
                pendingSlot = -1;
            }
        } else if (BrowserMods.QOL_REFILL.get() && selected == lastSelected && now.isEmpty() && lastCount == 1
                && !lastStack.isEmpty() && player.isAlive() && !player.hasInfiniteMaterials() && minecraft.gui.screen() == null) {
            // Used up (count went 1 → 0 in place). Wait a moment so the server has consumed it too.
            pendingItem = lastStack;
            pendingSlot = selected;
            pendingDelay = REFILL_DELAY;
        }
        if (now != lastRef || now.getCount() != lastCount || selected != lastSelected) {
            lastRef = now;
            lastCount = now.getCount();
            lastStack = now.isEmpty() ? ItemStack.EMPTY : now.copy();
        }
        lastSelected = selected;
    }

    /** The main-inventory slot with the same item: an exact match first, then (tools) any of that item. */
    private static int findRefill(final Inventory inventory, final ItemStack used) {
        int loose = -1;
        for (int slot = 9; slot < 36; slot++) {
            ItemStack stack = inventory.getItem(slot);
            if (stack.isEmpty() || !stack.is(used.getItem())) {
                continue;
            }
            if (ItemStack.isSameItemSameComponents(stack, used)) {
                return slot;
            }
            if (loose < 0 && used.isDamageableItem()) {
                loose = slot;
            }
        }
        return loose;
    }

    // ---- HUD --------------------------------------------------------------------

    /** Hud.extractRenderState's status-effect call: minimap, vanilla icons (moved left of the map), timers. */
    public static void extractEffects(final Hud hud, final GuiGraphicsExtractor graphics, final DeltaTracker deltaTracker) {
        BrowserMinimap.extract(graphics, deltaTracker);
        hud.extractEffects(graphics, deltaTracker);
        if (BrowserMods.QOL_EFFECT_TIMERS.get()) {
            extractTimers(graphics);
        }
    }

    /** The same placement as Hud.extractEffects, with the time left under each icon. */
    private static void extractTimers(final GuiGraphicsExtractor graphics) {
        Minecraft minecraft = Minecraft.getInstance();
        LocalPlayer player = minecraft.player;
        Collection<MobEffectInstance> effects = player.getActiveEffects();
        if (effects.isEmpty() || minecraft.gui.screen() != null && minecraft.gui.screen().showsActiveEffects()) {
            return;
        }
        float tickRate = minecraft.level.tickRateManager().tickrate();
        int right = BrowserMinimap.effectsRight(graphics);
        int beneficial = 0;
        int harmful = 0;
        for (MobEffectInstance instance : Ordering.natural().reverse().sortedCopy(effects)) {
            if (!instance.showIcon()) {
                continue;
            }
            int x = right;
            int y = minecraft.isDemo() ? 16 : 1;
            if (instance.getEffect().value().isBeneficial()) {
                x -= 25 * ++beneficial;
            } else {
                x -= 25 * ++harmful;
                y += 26;
            }
            Component time = MobEffectUtil.formatDuration(instance, 1.0F, tickRate);
            graphics.pose().pushMatrix();
            graphics.pose().translate(x + 12.0F, y + 16.5F);
            graphics.pose().scale(0.75F, 0.75F);
            graphics.centeredText(minecraft.font, time, 0, 0, 0xFFFFFFFF);
            graphics.pose().popMatrix();
            int amplifier = instance.getAmplifier();
            if (amplifier > 0 && amplifier < 10) {
                Component level = Component.translatable("enchantment.level." + (amplifier + 1));
                graphics.pose().pushMatrix();
                graphics.pose().translate(x + 22.0F - minecraft.font.width(level) * 0.75F, y + 2.0F);
                graphics.pose().scale(0.75F, 0.75F);
                graphics.text(minecraft.font, level, 0, 0, 0xFFFFFFFF, true);
                graphics.pose().popMatrix();
            }
        }
    }

    // ---- Tooltips ------------------------------------------------------------------

    /** ItemStack.getTooltipLines, on return: durability for damageable items. */
    public static List<Component> tooltipLines(final List<Component> lines, final ItemStack stack, final TooltipFlag flag) {
        if (!BrowserMods.QOL_DURABILITY.get() || lines.isEmpty() || !stack.isDamageableItem()
                || flag.isAdvanced() && stack.isDamaged()) {
            return lines;
        }
        int max = stack.getMaxDamage();
        int left = max - stack.getDamageValue();
        float fraction = (float) left / max;
        ChatFormatting color = fraction > 0.5F ? ChatFormatting.GREEN : fraction > 0.2F ? ChatFormatting.YELLOW : ChatFormatting.RED;
        List<Component> copy = new ArrayList<>(lines);
        copy.add(Component.translatable("item.durability", left, max).withStyle(color));
        return copy;
    }

    /** ItemStack.getTooltipImage, on return: the shulker grid, else AppleSkin's food row. */
    public static Optional<TooltipComponent> tooltipImage(final Optional<TooltipComponent> vanilla, final ItemStack stack) {
        if (vanilla.isEmpty() && BrowserMods.QOL_CONTAINER_PREVIEW.get()) {
            ItemContainerContents contents = stack.get(DataComponents.CONTAINER);
            if (contents != null && contents.nonEmptyItemCopyStream().findAny().isPresent()) {
                return Optional.of(new ContainerTooltip(contents.allItemsCopyStream().toList()));
            }
        }
        return BrowserAppleSkin.tooltipImage(vanilla, stack);
    }

    /** ItemContainerContents.addToTooltip, at entry: true skips vanilla's text lines (the grid shows them). */
    public static boolean hideContainerLines() {
        return BrowserMods.QOL_CONTAINER_PREVIEW.get();
    }

    /** ClientTooltipComponent.create(TooltipComponent), at entry: ours are not in vanilla's switch. */
    public static boolean isOwnTooltip(final TooltipComponent component) {
        return component instanceof ContainerTooltip || BrowserAppleSkin.isOwnTooltip(component);
    }

    public static ClientTooltipComponent clientTooltip(final TooltipComponent component) {
        if (component instanceof ContainerTooltip container) {
            return new ClientContainerTooltip(container.items());
        }
        return BrowserAppleSkin.clientTooltip(component);
    }

    public record ContainerTooltip(List<ItemStack> items) implements TooltipComponent {
    }

    /** Nine slots a row, drawn like a chest's. */
    static final class ClientContainerTooltip implements ClientTooltipComponent {
        private final List<ItemStack> items;
        private final int rows;

        ClientContainerTooltip(final List<ItemStack> items) {
            this.items = items;
            this.rows = Math.max(1, (items.size() + 8) / 9);
        }

        @Override
        public int getHeight(final Font font) {
            return this.rows * 18 + 4;
        }

        @Override
        public int getWidth(final Font font) {
            return 9 * 18 + 2;
        }

        @Override
        public void extractImage(final Font font, final int x, final int y, final int w, final int h, final GuiGraphicsExtractor graphics) {
            int height = this.rows * 18 + 2;
            graphics.fill(x, y, x + 9 * 18 + 2, y + height, 0xFF8B8B8B);
            for (int i = 0; i < this.rows * 9; i++) {
                int sx = x + 1 + i % 9 * 18;
                int sy = y + 1 + i / 9 * 18;
                graphics.fill(sx, sy, sx + 18, sy + 1, 0xFF373737);
                graphics.fill(sx, sy, sx + 1, sy + 18, 0xFF373737);
                graphics.fill(sx + 1, sy + 17, sx + 18, sy + 18, 0xFFFFFFFF);
                graphics.fill(sx + 17, sy + 1, sx + 18, sy + 17, 0xFFFFFFFF);
                if (i < this.items.size()) {
                    ItemStack stack = this.items.get(i);
                    if (!stack.isEmpty()) {
                        graphics.item(stack, sx + 1, sy + 1);
                        graphics.itemDecorations(font, stack, sx + 1, sy + 1);
                    }
                }
            }
        }
    }
}
