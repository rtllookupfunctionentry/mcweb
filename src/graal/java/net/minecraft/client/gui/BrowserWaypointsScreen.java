package net.minecraft.client.gui;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.ConfirmScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.network.chat.Component;
import net.minecraft.util.Mth;

/** Waypoint list (MC-Web mods, U): this dimension's nearest first, then the other dimensions'. */
public class BrowserWaypointsScreen extends Screen {
    private static final int ROW = 18;
    private final Screen parent;
    private final List<BrowserWaypoints.Waypoint> rows = new ArrayList<>();
    private BrowserWaypoints.Waypoint selected;
    private int scroll;
    private Button edit;
    private Button delete;
    private Button toggle;
    private Button teleport;

    public BrowserWaypointsScreen(final Screen parent) {
        super(Component.translatable("mcweb.waypoints.title"));
        this.parent = parent;
    }

    private int listTop() {
        return 30;
    }

    private int listBottom() {
        return this.height - 58;
    }

    private int listLeft() {
        return this.width / 2 - 160;
    }

    @Override
    protected void init() {
        this.refreshRows();
        int left = this.width / 2 - 160;
        int y1 = this.height - 52;
        int y2 = this.height - 28;
        this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.add"), button ->
                this.minecraft.gui.setScreen(new BrowserWaypointEditScreen(this, BrowserWaypoints.atPlayer(), true)))
                .bounds(left, y1, 77, 20).build());
        this.edit = this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.edit_button"), button -> this.editSelected())
                .bounds(left + 81, y1, 77, 20).build());
        this.delete = this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.delete"), button -> this.deleteSelected())
                .bounds(left + 162, y1, 77, 20).build());
        this.toggle = this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.hide"), button -> {
            if (this.selected != null) {
                this.selected.visible = !this.selected.visible;
                BrowserWaypoints.save();
                this.updateButtons();
            }
        }).bounds(left + 243, y1, 77, 20).build());
        this.teleport = this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.teleport"), button -> {
            if (this.selected != null) {
                BrowserWaypoints.teleport(this.selected);
                this.minecraft.gui.setScreen(null);
            }
        }).bounds(left, y2, 158, 20).build());
        this.addRenderableWidget(Button.builder(Component.translatable("gui.done"), button -> this.onClose())
                .bounds(left + 162, y2, 158, 20).build());
        this.updateButtons();
    }

    private void refreshRows() {
        this.rows.clear();
        LocalPlayer player = this.minecraft.player;
        String dimension = BrowserWaypoints.currentDimension();
        List<BrowserWaypoints.Waypoint> here = new ArrayList<>();
        List<BrowserWaypoints.Waypoint> other = new ArrayList<>();
        for (BrowserWaypoints.Waypoint waypoint : BrowserWaypoints.all()) {
            (dimension.equals(waypoint.dimension) ? here : other).add(waypoint);
        }
        if (player != null) {
            here.sort(Comparator.comparingDouble(w -> w.distanceTo(player.getX(), player.getY(), player.getZ())));
        }
        other.sort(Comparator.comparing((BrowserWaypoints.Waypoint w) -> w.dimension).thenComparing(w -> w.name));
        this.rows.addAll(here);
        this.rows.addAll(other);
        if (!this.rows.contains(this.selected)) {
            this.selected = null;
        }
        this.scroll = Mth.clamp(this.scroll, 0, this.maxScroll());
    }

    private int maxScroll() {
        return Math.max(0, this.rows.size() * ROW - (this.listBottom() - this.listTop()));
    }

    private void updateButtons() {
        boolean any = this.selected != null;
        this.edit.active = any;
        this.delete.active = any;
        this.toggle.active = any;
        this.toggle.setMessage(Component.translatable(any && !this.selected.visible ? "mcweb.waypoints.show" : "mcweb.waypoints.hide"));
        this.teleport.active = any && BrowserWaypoints.canTeleport();
        this.teleport.visible = BrowserWaypoints.canTeleport();
    }

    private void editSelected() {
        if (this.selected != null) {
            this.minecraft.gui.setScreen(new BrowserWaypointEditScreen(this, this.selected, false));
        }
    }

    private void deleteSelected() {
        BrowserWaypoints.Waypoint target = this.selected;
        if (target == null) {
            return;
        }
        this.minecraft.gui.setScreen(new ConfirmScreen(yes -> {
            if (yes) {
                BrowserWaypoints.remove(target);
            }
            this.minecraft.gui.setScreen(this);
        }, Component.translatable("mcweb.waypoints.delete_title"), Component.literal(target.name)));
    }

    private BrowserWaypoints.Waypoint rowAt(final double mouseX, final double mouseY) {
        if (mouseX < this.listLeft() || mouseX >= this.listLeft() + 320 || mouseY < this.listTop() || mouseY >= this.listBottom()) {
            return null;
        }
        int index = (int) (mouseY - this.listTop() + this.scroll) / ROW;
        return index >= 0 && index < this.rows.size() ? this.rows.get(index) : null;
    }

    @Override
    public boolean mouseClicked(final MouseButtonEvent event, final boolean doubleClick) {
        if (super.mouseClicked(event, doubleClick)) {
            return true;
        }
        BrowserWaypoints.Waypoint row = this.rowAt(event.x(), event.y());
        if (row != null) {
            this.selected = row;
            this.updateButtons();
            if (doubleClick) {
                this.editSelected();
            }
            return true;
        }
        return false;
    }

    @Override
    public boolean mouseScrolled(final double x, final double y, final double scrollX, final double scrollY) {
        this.scroll = Mth.clamp(this.scroll - (int) Math.round(scrollY * ROW), 0, this.maxScroll());
        return true;
    }

    @Override
    public boolean keyPressed(final KeyEvent event) {
        if (BrowserMods.KEY_WAYPOINTS.matches(event)) {
            this.onClose();
            return true;
        }
        if (event.key() == 261 && this.selected != null) {
            this.deleteSelected();
            return true;
        }
        return super.keyPressed(event);
    }

    @Override
    public void onClose() {
        this.minecraft.gui.setScreen(this.parent);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }

    @Override
    public void extractBackground(final GuiGraphicsExtractor graphics, final int mouseX, final int mouseY, final float a) {
        this.extractTransparentBackground(graphics);
    }

    @Override
    public void extractRenderState(final GuiGraphicsExtractor graphics, final int mouseX, final int mouseY, final float a) {
        super.extractRenderState(graphics, mouseX, mouseY, a);
        graphics.centeredText(this.font, this.title, this.width / 2, 12, 0xFFFFFFFF);
        int left = this.listLeft();
        int top = this.listTop();
        int bottom = this.listBottom();
        graphics.fill(left, top, left + 320, bottom, 0x80000000);
        if (this.rows.isEmpty()) {
            graphics.centeredText(this.font, Component.translatable("mcweb.waypoints.empty"), this.width / 2, top + 12, 0xFFA0A0A0);
            return;
        }
        LocalPlayer player = this.minecraft.player;
        String dimension = BrowserWaypoints.currentDimension();
        BrowserWaypoints.Waypoint hovered = this.rowAt(mouseX, mouseY);
        graphics.enableScissor(left, top, left + 320, bottom);
        for (int i = 0; i < this.rows.size(); i++) {
            int y = top + i * ROW - this.scroll;
            if (y + ROW < top || y > bottom) {
                continue;
            }
            BrowserWaypoints.Waypoint waypoint = this.rows.get(i);
            if (waypoint == this.selected) {
                graphics.fill(left, y, left + 320, y + ROW, 0xFF404040);
                graphics.outline(left, y, 320, ROW, 0xFFA0A0A0);
            } else if (waypoint == hovered) {
                graphics.fill(left, y, left + 320, y + ROW, 0x30FFFFFF);
            }
            BrowserWaypoints.icon(graphics, this.font, left + 10, y + 9, waypoint);
            int color = waypoint.visible ? 0xFFFFFFFF : 0xFF808080;
            graphics.text(this.font, this.font.plainSubstrByWidth(waypoint.name, 120), left + 22, y + 5, color);
            graphics.text(this.font, waypoint.x + ", " + waypoint.y + ", " + waypoint.z, left + 148, y + 5, 0xFFC0C0C0);
            String right;
            if (dimension.equals(waypoint.dimension)) {
                right = player == null ? "" : (int) waypoint.distanceTo(player.getX(), player.getY(), player.getZ()) + "m";
            } else {
                String id = waypoint.dimension;
                right = id.substring(id.indexOf(':') + 1).replace('_', ' ');
            }
            graphics.text(this.font, right, left + 316 - this.font.width(right), y + 5, 0xFFA0A0A0);
        }
        graphics.disableScissor();
    }
}
