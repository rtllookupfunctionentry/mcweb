package net.minecraft.client.gui.screens.inventory;

import net.minecraft.client.BrowserMods;
import net.minecraft.client.Minecraft;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.AbstractContainerMenu;
import net.minecraft.world.inventory.ContainerInput;
import net.minecraft.world.inventory.InventoryMenu;
import net.minecraft.world.inventory.ResultSlot;
import net.minecraft.world.inventory.Slot;
import net.minecraft.world.item.ItemStack;

/**
 * Mouse Tweaks (MC-Web mods; BSD-3 original by YaLTeR, behaviour reimplemented
 * here with vanilla clicks only, so it works on any server):
 * <ul>
 * <li>Right-drag with an item places one in every slot the mouse crosses, at
 * once, including slots that already hold that item.</li>
 * <li>Left-drag with an item gathers that item from every slot crossed onto
 * the cursor; with Shift held it shift-clicks those slots instead.</li>
 * <li>Shift + left-drag with an empty cursor shift-clicks every slot crossed.</li>
 * <li>The scroll wheel over an item moves one at a time between the two
 * inventories (down pushes it out, up pulls more in).</li>
 * </ul>
 *
 * <p>Hooks (build.gradle, "mods" pre-pass), all in AbstractContainerScreen:
 * {@code mouseClicked} calls {@link #onPress} first; {@code mouseDragged}
 * returns true without vanilla when {@link #onDrag} says so;
 * {@code mouseReleased} calls {@link #onRelease} first (which turns vanilla's
 * release into a no-op after a tweak); {@code mouseScrolled} returns through
 * {@link #onScroll}. The creative screen is left alone (its slots are not
 * the menu's).</p>
 */
public final class BrowserMouseTweaks {
    private static int button = -1;
    private static Slot pressSlot;
    private static Slot lastSlot;
    private static boolean carriedAtPress;
    private static boolean used;

    private BrowserMouseTweaks() {
    }

    private static boolean supported(final AbstractContainerScreen<?> screen) {
        return !(screen instanceof CreativeModeInventoryScreen) && Minecraft.getInstance().player != null
                && Minecraft.getInstance().gameMode != null;
    }

    public static void onPress(final AbstractContainerScreen<?> screen, final MouseButtonEvent event) {
        button = event.button();
        pressSlot = screen.getHoveredSlot(event.x(), event.y());
        lastSlot = pressSlot;
        carriedAtPress = !screen.menu.getCarried().isEmpty();
        used = false;
    }

    /** True: the drag was a tweak and vanilla must not see it (no drag-split). */
    public static boolean onDrag(final AbstractContainerScreen<?> screen, final MouseButtonEvent event) {
        if (event.button() != button || !supported(screen)) {
            return false;
        }
        Slot slot = screen.getHoveredSlot(event.x(), event.y());
        if (slot == null || slot == lastSlot) {
            return used;
        }
        Slot previous = lastSlot;
        lastSlot = slot;
        ItemStack carried = screen.menu.getCarried();
        if (button == 1) {
            if (!BrowserMods.MT_RMB.get() || carried.isEmpty()) {
                return used;
            }
            if (!used) {
                begin(screen);
                if (carriedAtPress && previous != null && previous == pressSlot) {
                    placeOne(screen, previous);
                }
            }
            placeOne(screen, slot);
            return true;
        }
        if (button != 0) {
            return used;
        }
        boolean shift = event.hasShiftDown();
        if (carried.isEmpty()) {
            // Vanilla already shift-clicked the slot the drag started on.
            if (!shift || !BrowserMods.MT_LMB_SHIFT.get() || !slot.hasItem() || carriedAtPress) {
                return used;
            }
            used = true;
            click(screen, slot, 0, ContainerInput.QUICK_MOVE);
            return true;
        }
        if (!BrowserMods.MT_LMB_ITEM.get() || !sameItem(slot, carried)) {
            return used;
        }
        if (!used) {
            begin(screen);
            if (previous != null && previous == pressSlot && sameItem(previous, carried)) {
                gather(screen, previous, shift);
            }
        }
        gather(screen, slot, shift);
        return true;
    }

    /** The first tweak of a drag: vanilla's drag-split stops, and its release will do nothing. */
    private static void begin(final AbstractContainerScreen<?> screen) {
        used = true;
        screen.isQuickCrafting = false;
        screen.quickCraftSlots.clear();
    }

    public static void onRelease(final AbstractContainerScreen<?> screen, final MouseButtonEvent event) {
        if (used && event.button() == button) {
            screen.isQuickCrafting = false;
            screen.quickCraftSlots.clear();
            screen.doubleclick = false;
            screen.skipNextRelease = true;
        }
        if (event.button() == button) {
            button = -1;
            used = false;
            pressSlot = null;
            lastSlot = null;
        }
    }

    private static boolean sameItem(final Slot slot, final ItemStack carried) {
        return slot.isActive() && slot.hasItem() && ItemStack.isSameItemSameComponents(slot.getItem(), carried);
    }

    private static boolean hasRoom(final Slot slot, final ItemStack stack) {
        if (!slot.isActive() || !slot.mayPlace(stack)) {
            return false;
        }
        ItemStack inSlot = slot.getItem();
        if (inSlot.isEmpty()) {
            return true;
        }
        return ItemStack.isSameItemSameComponents(inSlot, stack) && inSlot.getCount() < slot.getMaxStackSize(stack);
    }

    private static void placeOne(final AbstractContainerScreen<?> screen, final Slot slot) {
        ItemStack carried = screen.menu.getCarried();
        if (!carried.isEmpty() && hasRoom(slot, carried)) {
            click(screen, slot, 1, ContainerInput.PICKUP);
        }
    }

    /** Takes the slot's stack onto the cursor (or shift-clicks it), if it all fits. */
    private static void gather(final AbstractContainerScreen<?> screen, final Slot slot, final boolean shift) {
        if (shift) {
            click(screen, slot, 0, ContainerInput.QUICK_MOVE);
            return;
        }
        ItemStack carried = screen.menu.getCarried();
        if (!slot.mayPickup(Minecraft.getInstance().player)) {
            return;
        }
        if (!slot.mayPlace(carried)) {
            // Output slots: one click takes what fits onto the cursor.
            click(screen, slot, 0, ContainerInput.PICKUP);
            return;
        }
        if (carried.getCount() + slot.getItem().getCount() > carried.getMaxStackSize()) {
            return;
        }
        // Drop the cursor stack onto the slot (they merge), then pick the whole slot up.
        click(screen, slot, 0, ContainerInput.PICKUP);
        click(screen, slot, 0, ContainerInput.PICKUP);
    }

    private static void click(final AbstractContainerScreen<?> screen, final Slot slot, final int buttonNum, final ContainerInput input) {
        screen.slotClicked(slot, slot.index, buttonNum, input);
    }

    /** AbstractContainerScreen.mouseScrolled, on return: vanilla's answer (bundles) wins. */
    public static boolean onScroll(final boolean vanilla, final AbstractContainerScreen<?> screen, final double x, final double y,
                                   final double scrollX, final double scrollY) {
        if (vanilla || scrollY == 0.0 || !BrowserMods.MT_WHEEL.get() || !supported(screen)) {
            return vanilla;
        }
        Slot hovered = screen.hoveredSlot;
        if (hovered == null || !hovered.isActive() || !hovered.hasItem() || !screen.menu.getCarried().isEmpty()
                || hovered instanceof ResultSlot) {
            return false;
        }
        boolean push = scrollY < 0.0 != BrowserMods.MT_WHEEL_INVERT.get();
        ItemStack stack = hovered.getItem();
        AbstractContainerMenu menu = screen.menu;
        if (push) {
            if (!hovered.mayPickup(Minecraft.getInstance().player) || !hovered.mayPlace(stack)) {
                return true;
            }
            Slot target = findSlot(menu, hovered, stack, true);
            if (target == null) {
                target = findSlot(menu, hovered, stack, false);
            }
            if (target != null) {
                // Whole stack up, one into the target, the rest back.
                click(screen, hovered, 0, ContainerInput.PICKUP);
                click(screen, target, 1, ContainerInput.PICKUP);
                click(screen, hovered, 0, ContainerInput.PICKUP);
            }
        } else {
            if (!hasRoom(hovered, stack)) {
                return true;
            }
            Slot source = findSource(menu, hovered, stack);
            if (source != null) {
                click(screen, source, 0, ContainerInput.PICKUP);
                click(screen, hovered, 1, ContainerInput.PICKUP);
                click(screen, source, 0, ContainerInput.PICKUP);
            }
        }
        return true;
    }

    /** The other inventory: the container that is not the hovered slot's (hotbar ↔ main in the player's own screen). */
    private static boolean isOther(final AbstractContainerMenu menu, final Slot hovered, final Slot slot) {
        if (slot == hovered || !slot.isActive() || slot instanceof ResultSlot) {
            return false;
        }
        if (menu instanceof InventoryMenu) {
            if (!(hovered.container instanceof Inventory) || !(slot.container instanceof Inventory)) {
                return false;
            }
            int from = hovered.getContainerSlot();
            int to = slot.getContainerSlot();
            return from < 36 && to < 36 && from < 9 != to < 9;
        }
        return slot.container != hovered.container;
    }

    /** A slot in the other inventory that takes one more: a matching stack first (stacking), then an empty one. */
    private static Slot findSlot(final AbstractContainerMenu menu, final Slot hovered, final ItemStack stack, final boolean matching) {
        boolean lastFirst = BrowserMods.MT_WHEEL_ORDER.get() == 0;
        int size = menu.slots.size();
        for (int n = 0; n < size; n++) {
            Slot slot = menu.slots.get(lastFirst ? size - 1 - n : n);
            if (!isOther(menu, hovered, slot) || slot.hasItem() != matching || !hasRoom(slot, stack)) {
                continue;
            }
            return slot;
        }
        return null;
    }

    private static Slot findSource(final AbstractContainerMenu menu, final Slot hovered, final ItemStack stack) {
        boolean lastFirst = BrowserMods.MT_WHEEL_ORDER.get() == 0;
        int size = menu.slots.size();
        for (int n = 0; n < size; n++) {
            Slot slot = menu.slots.get(lastFirst ? size - 1 - n : n);
            if (isOther(menu, hovered, slot) && sameItem(slot, stack) && slot.mayPickup(Minecraft.getInstance().player)
                    && slot.mayPlace(stack)) {
                return slot;
            }
        }
        return null;
    }
}
