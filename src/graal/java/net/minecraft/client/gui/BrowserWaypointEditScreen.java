package net.minecraft.client.gui;

import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.ConfirmScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.network.chat.Component;

/** Waypoint editor (MC-Web mods): name, coordinates, colour, visibility. New waypoints are added on Save. */
public class BrowserWaypointEditScreen extends Screen {
    private final Screen parent;
    private final BrowserWaypoints.Waypoint waypoint;
    private final boolean isNew;
    private EditBox name;
    private EditBox x;
    private EditBox y;
    private EditBox z;
    private Button colorButton;
    private Button visibleButton;
    private int color;
    private boolean visible;
    // Field values kept across re-init (window resize).
    private String nameValue;
    private String xValue;
    private String yValue;
    private String zValue;

    public BrowserWaypointEditScreen(final Screen parent, final BrowserWaypoints.Waypoint waypoint, final boolean isNew) {
        super(Component.translatable(isNew ? "mcweb.waypoints.new" : "mcweb.waypoints.edit"));
        this.parent = parent;
        this.waypoint = waypoint;
        this.isNew = isNew;
        this.color = waypoint.color;
        this.visible = waypoint.visible;
        this.nameValue = waypoint.name;
        this.xValue = Integer.toString(waypoint.x);
        this.yValue = Integer.toString(waypoint.y);
        this.zValue = Integer.toString(waypoint.z);
    }

    @Override
    protected void init() {
        int left = this.width / 2 - 100;
        int top = Math.max(30, this.height / 2 - 80);
        this.name = new EditBox(this.font, left, top + 12, 200, 20, Component.translatable("mcweb.waypoints.name"));
        this.name.setMaxLength(32);
        this.name.setValue(this.nameValue);
        this.name.setResponder(value -> this.nameValue = value);
        this.addRenderableWidget(this.name);

        int boxY = top + 48;
        this.x = coordinate(left, boxY, this.xValue, value -> this.xValue = value);
        this.y = coordinate(left + 68, boxY, this.yValue, value -> this.yValue = value);
        this.z = coordinate(left + 136, boxY, this.zValue, value -> this.zValue = value);

        int row = top + 76;
        this.colorButton = this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.color"), button -> {
            this.color = (this.color + 1) % BrowserWaypoints.COLORS.length;
        }).bounds(left, row, 98, 20).build());
        this.visibleButton = this.addRenderableWidget(Button.builder(this.visibleLabel(), button -> {
            this.visible = !this.visible;
            button.setMessage(this.visibleLabel());
        }).bounds(left + 102, row, 98, 20).build());
        this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.here"), button -> {
            LocalPlayer player = this.minecraft.player;
            if (player != null) {
                this.x.setValue(Integer.toString(player.getBlockX()));
                this.y.setValue(Integer.toString(player.getBlockY()));
                this.z.setValue(Integer.toString(player.getBlockZ()));
            }
        }).bounds(left, row + 24, 200, 20).build());

        int buttons = row + 56;
        int count = this.isNew ? 2 : 3;
        int width = (200 - (count - 1) * 4) / count;
        this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.save"), button -> this.save())
                .bounds(left, buttons, width, 20).build());
        this.addRenderableWidget(Button.builder(Component.translatable("gui.cancel"), button -> this.onClose())
                .bounds(left + width + 4, buttons, width, 20).build());
        if (!this.isNew) {
            this.addRenderableWidget(Button.builder(Component.translatable("mcweb.waypoints.delete"), button -> this.confirmDelete())
                    .bounds(left + (width + 4) * 2, buttons, width, 20).build());
        }
        this.setInitialFocus(this.name);
    }

    private EditBox coordinate(final int left, final int top, final String value, final java.util.function.Consumer<String> keep) {
        EditBox box = new EditBox(this.font, left, top, 64, 20, Component.empty());
        box.setMaxLength(9);
        box.setValue(value);
        box.setResponder(text -> {
            keep.accept(text);
            box.setTextColor(EditBox.DEFAULT_TEXT_COLOR);
        });
        return this.addRenderableWidget(box);
    }

    private Component visibleLabel() {
        return Component.translatable(this.visible ? "mcweb.waypoints.shown" : "mcweb.waypoints.hidden");
    }

    private static Integer parse(final EditBox box) {
        try {
            int value = Integer.parseInt(box.getValue().trim());
            if (Math.abs(value) <= 30_000_000) {
                return value;
            }
        } catch (NumberFormatException ignored) {
            // Shown in red below.
        }
        box.setTextColor(0xFFFF5555);
        return null;
    }

    private void save() {
        Integer px = parse(this.x);
        Integer py = parse(this.y);
        Integer pz = parse(this.z);
        if (px == null || py == null || pz == null) {
            return;
        }
        String trimmed = this.name.getValue().trim();
        this.waypoint.name = trimmed.isEmpty() ? this.waypoint.name : trimmed;
        this.waypoint.x = px;
        this.waypoint.y = py;
        this.waypoint.z = pz;
        this.waypoint.color = this.color;
        this.waypoint.visible = this.visible;
        if (this.isNew) {
            BrowserWaypoints.add(this.waypoint);
        } else {
            BrowserWaypoints.save();
        }
        this.onClose();
    }

    private void confirmDelete() {
        this.minecraft.gui.setScreen(new ConfirmScreen(yes -> {
            if (yes) {
                BrowserWaypoints.remove(this.waypoint);
                this.minecraft.gui.setScreen(this.parent);
            } else {
                this.minecraft.gui.setScreen(this);
            }
        }, Component.translatable("mcweb.waypoints.delete_title"), Component.literal(this.waypoint.name)));
    }

    @Override
    public boolean keyPressed(final KeyEvent event) {
        if (event.key() == 257 || event.key() == 335) {
            this.save();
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
        int left = this.width / 2 - 100;
        int top = Math.max(30, this.height / 2 - 80);
        graphics.centeredText(this.font, this.title, this.width / 2, top - 18, 0xFFFFFFFF);
        graphics.text(this.font, Component.translatable("mcweb.waypoints.name"), left, top, 0xFFA0A0A0);
        graphics.text(this.font, "X", left, top + 38, 0xFFA0A0A0);
        graphics.text(this.font, "Y", left + 68, top + 38, 0xFFA0A0A0);
        graphics.text(this.font, "Z", left + 136, top + 38, 0xFFA0A0A0);
        // The colour as a swatch on its button.
        int sx = this.colorButton.getX() + this.colorButton.getWidth() - 16;
        int sy = this.colorButton.getY() + 5;
        graphics.fill(sx - 1, sy - 1, sx + 11, sy + 11, 0xFF000000);
        graphics.fill(sx, sy, sx + 10, sy + 10, BrowserWaypoints.COLORS[this.color]);
    }
}
