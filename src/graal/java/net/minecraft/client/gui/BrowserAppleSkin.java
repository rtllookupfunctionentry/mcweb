package net.minecraft.client.gui;

import com.mojang.blaze3d.platform.NativeImage;
import java.io.InputStream;
import java.util.Optional;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.inventory.tooltip.ClientTooltipComponent;
import net.minecraft.client.multiplayer.ClientPacketListener;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.client.renderer.RenderPipelines;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.core.component.DataComponents;
import net.minecraft.network.protocol.common.custom.BrowserFoodPayload;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.minecraft.resources.Identifier;
import net.minecraft.server.packs.resources.Resource;
import net.minecraft.util.Mth;
import net.minecraft.util.RandomSource;
import net.minecraft.util.Util;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.food.FoodData;
import net.minecraft.world.food.FoodProperties;
import net.minecraft.world.inventory.tooltip.TooltipComponent;
import net.minecraft.world.item.ItemStack;

/**
 * AppleSkin (MC-Web mods; Unlicense original by squeek502, behaviour
 * reimplemented here): food values in tooltips, the saturation overlay on the
 * hunger bar, the exhaustion underlay behind it, and a flashing preview of the
 * hunger, saturation and health a held food would restore.
 *
 * <p>Hooks (build.gradle, "mods" pre-pass): {@code Hud.extractPlayerHealth}
 * calls {@link #extractFood} and {@link #extractHearts} instead of the vanilla
 * methods (which they call first); the jitter rolls in both go through
 * {@link #foodJitter} and {@link #heartJitter} so the overlays shake with the
 * icons; {@code ItemStack.getTooltipImage} and {@code ClientTooltipComponent.create}
 * reach {@link #tooltipImage} and {@link #clientTooltip} through
 * {@link BrowserQol} (which also adds the shulker box preview);
 * {@code ClientPacketListener.handleCustomPayload} hands unknown payloads to
 * {@link #handlePayload}.</p>
 */
public final class BrowserAppleSkin {
    private static final Identifier FOOD_EMPTY = Identifier.withDefaultNamespace("hud/food_empty");
    private static final Identifier FOOD_HALF = Identifier.withDefaultNamespace("hud/food_half");
    private static final Identifier FOOD_FULL = Identifier.withDefaultNamespace("hud/food_full");
    private static final Identifier FOOD_HALF_HUNGER = Identifier.withDefaultNamespace("hud/food_half_hunger");
    private static final Identifier FOOD_FULL_HUNGER = Identifier.withDefaultNamespace("hud/food_full_hunger");
    private static final Identifier HEART_FULL = Identifier.withDefaultNamespace("hud/heart/full");
    private static final Identifier HEART_HALF = Identifier.withDefaultNamespace("hud/heart/half");
    private static final Identifier HEART_HARDCORE_FULL = Identifier.withDefaultNamespace("hud/heart/hardcore_full");
    private static final Identifier HEART_HARDCORE_HALF = Identifier.withDefaultNamespace("hud/heart/hardcore_half");
    private static final Identifier FOOD_SPRITE_FILE = Identifier.withDefaultNamespace("textures/gui/sprites/hud/food_full.png");
    private static final Identifier SATURATION_TEXTURE = Identifier.fromNamespaceAndPath("mcweb", "appleskin/saturation");
    private static final int SATURATION_COLOR = 0xFFF2C12E;
    private static final int EXHAUSTION_COLOR = 0x66FFFFFF;

    /** 0: not built yet, 1: ready, -1: the food sprite could not be read (no overlay). */
    private static int saturationTextureState;

    private static final int[] foodJitter = new int[10];
    private static int foodJitterCount;
    private static final int[] heartJitter = new int[64];
    private static int heartJitterCount;

    // Latest server sync.
    private static LocalPlayer syncedPlayer;
    private static float syncedExhaustion;

    private BrowserAppleSkin() {
    }

    // ---- HUD ----------------------------------------------------------------

    /** Hud.extractFood's random.nextInt(3): the same roll, remembered per icon. */
    public static int foodJitter(final RandomSource random, final int bound) {
        int value = random.nextInt(bound);
        if (foodJitterCount < foodJitter.length) {
            foodJitter[foodJitterCount++] = value - 1;
        }
        return value;
    }

    /** Hud.extractHearts' random.nextInt(2). The loop runs from the last heart down, so call k is heart (count - 1 - k). */
    public static int heartJitter(final RandomSource random, final int bound) {
        int value = random.nextInt(bound);
        if (heartJitterCount < heartJitter.length) {
            heartJitter[heartJitterCount++] = value;
        }
        return value;
    }

    /** Hud.extractPlayerHealth → food bar: exhaustion under it, saturation and the eat preview over it. */
    public static void extractFood(final Hud hud, final GuiGraphicsExtractor graphics, final Player player, final int yLineBase,
                                   final int xRight) {
        FoodData food = player.getFoodData();
        if (BrowserMods.APPLESKIN_EXHAUSTION.get() && syncedPlayer == player) {
            int width = (int) (Mth.clamp(syncedExhaustion / 4.0F, 0.0F, 1.0F) * 81.0F);
            if (width > 0) {
                graphics.fill(xRight - width, yLineBase, xRight, yLineBase + 9, EXHAUSTION_COLOR);
            }
        }
        foodJitterCount = 0;
        hud.extractFood(graphics, player, yLineBase, xRight);
        boolean jitter = foodJitterCount == 10;

        FoodProperties held = BrowserMods.APPLESKIN_HUNGER_PREVIEW.get() ? heldFood(player) : null;
        float alpha = flashAlpha();
        if (BrowserMods.APPLESKIN_SATURATION.get()) {
            float saturation = food.getSaturationLevel();
            drawSaturation(graphics, saturation, 0.0F, xRight, yLineBase, jitter, -1);
            if (held != null) {
                int newFood = Math.min(food.getFoodLevel() + held.nutrition(), 20);
                float newSaturation = Math.min(saturation + held.saturation(), newFood);
                if (newSaturation > saturation) {
                    drawSaturation(graphics, newSaturation, saturation, xRight, yLineBase, jitter, alphaColor(alpha));
                }
            }
        }
        if (held != null) {
            int current = food.getFoodLevel();
            int newFood = Math.min(current + held.nutrition(), 20);
            boolean hunger = player.hasEffect(net.minecraft.world.effect.MobEffects.HUNGER);
            int color = alphaColor(alpha);
            for (int i = 0; i < 10; i++) {
                int halves = i * 2;
                if (halves >= newFood || halves + 2 <= current) {
                    continue;
                }
                int x = xRight - i * 8 - 9;
                int y = yLineBase + (jitter ? foodJitter[i] : 0);
                Identifier sprite = halves + 1 < newFood ? (hunger ? FOOD_FULL_HUNGER : FOOD_FULL) : (hunger ? FOOD_HALF_HUNGER : FOOD_HALF);
                graphics.blitSprite(RenderPipelines.GUI_TEXTURED, sprite, x, y, 9, 9, color);
            }
        }
    }

    /**
     * Saturation icons from {@code from} (exclusive) to {@code to} points, two
     * points per icon in quarter steps; color -1 is solid.
     */
    private static void drawSaturation(final GuiGraphicsExtractor graphics, final float to, final float from, final int xRight,
                                       final int yLineBase, final boolean jitter, final int color) {
        if (to <= 0.0F || !saturationTexture()) {
            return;
        }
        for (int i = 0; i < 10; i++) {
            float start = i * 2.0F;
            if (start >= to) {
                break;
            }
            if (start + 2.0F <= from) {
                continue;
            }
            float inIcon = Math.min(to - start, 2.0F);
            int quarters = Mth.clamp(Mth.ceil(inIcon / 0.5F), 1, 4);
            int x = xRight - i * 8 - 9;
            int y = yLineBase + (jitter ? foodJitter[i] : 0);
            graphics.blit(RenderPipelines.GUI_TEXTURED, SATURATION_TEXTURE, x, y, (quarters - 1) * 9, 0.0F, 9, 9, 36, 9, color);
        }
    }

    /** Hud.extractPlayerHealth → hearts, then the flashing health a held food would heal. */
    public static void extractHearts(final Hud hud, final GuiGraphicsExtractor graphics, final Player player, final int xLeft,
                                     final int yLineBase, final int healthRowHeight, final int heartOffsetIndex, final float maxHealth,
                                     final int currentHealth, final int oldHealth, final int absorption, final boolean blink) {
        heartJitterCount = 0;
        hud.extractHearts(graphics, player, xLeft, yLineBase, healthRowHeight, heartOffsetIndex, maxHealth, currentHealth, oldHealth,
                absorption, blink);
        if (!BrowserMods.APPLESKIN_HEALTH_PREVIEW.get()) {
            return;
        }
        FoodProperties held = heldFood(player);
        if (held == null) {
            return;
        }
        FoodData food = player.getFoodData();
        int newFood = Math.min(food.getFoodLevel() + held.nutrition(), 20);
        float newSaturation = Math.min(food.getSaturationLevel() + held.saturation(), newFood);
        float exhaustion = syncedPlayer == player ? syncedExhaustion : 0.0F;
        float heal = estimateHealing(newFood, newSaturation, exhaustion, player.getHealth(), player.getMaxHealth());
        int target = Math.min(Mth.ceil(player.getHealth() + heal), Mth.ceil(maxHealth));
        if (target <= currentHealth) {
            return;
        }
        boolean hardcore = player.level().getLevelData().isHardcore();
        int containers = Mth.ceil(maxHealth / 2.0F);
        int totalContainers = containers + Mth.ceil(absorption / 2.0F);
        boolean jitter = heartJitterCount == totalContainers;
        int color = alphaColor(flashAlpha());
        for (int index = currentHealth / 2; index < containers; index++) {
            int halves = index * 2;
            if (halves >= target) {
                break;
            }
            int x = xLeft + index % 10 * 8;
            int y = yLineBase - index / 10 * healthRowHeight;
            if (jitter) {
                y += heartJitter[totalContainers - 1 - index];
            }
            if (index == heartOffsetIndex) {
                y -= 2;
            }
            boolean half = halves + 1 == target;
            Identifier sprite = hardcore ? (half ? HEART_HARDCORE_HALF : HEART_HARDCORE_FULL) : (half ? HEART_HALF : HEART_FULL);
            graphics.blitSprite(RenderPipelines.GUI_TEXTURED, sprite, x, y, 9, 9, color);
        }
    }

    /** Natural regeneration from the given food state until it stops (FoodData.tick's rules, in whole steps). */
    private static float estimateHealing(float food, float saturation, float exhaustion, final float health, final float maxHealth) {
        float healed = 0.0F;
        for (int step = 0; step < 200 && health + healed < maxHealth; step++) {
            if (saturation > 0.0F && food >= 20.0F) {
                float spent = Math.min(saturation, 6.0F);
                healed += spent / 6.0F;
                exhaustion += spent;
            } else if (food >= 18.0F) {
                healed += 1.0F;
                exhaustion += 6.0F;
            } else {
                break;
            }
            while (exhaustion > 4.0F) {
                exhaustion -= 4.0F;
                if (saturation > 0.0F) {
                    saturation = Math.max(saturation - 1.0F, 0.0F);
                } else {
                    food = Math.max(food - 1.0F, 0.0F);
                }
            }
        }
        return Math.min(healed, maxHealth - health);
    }

    private static FoodProperties heldFood(final Player player) {
        FoodProperties food = player.getMainHandItem().get(DataComponents.FOOD);
        if (food == null) {
            food = player.getOffhandItem().get(DataComponents.FOOD);
        }
        return food != null && player.canEat(food.canAlwaysEat()) ? food : null;
    }

    /** AppleSkin's flash: a slow pulse between faint and clearly visible. */
    private static float flashAlpha() {
        double phase = (Util.getMillis() % 1500L) / 1500.0 * Math.PI * 2.0;
        return 0.2F + 0.45F * (float) (0.5 + 0.5 * Math.sin(phase));
    }

    private static int alphaColor(final float alpha) {
        return (int) (alpha * 255.0F) << 24 | 0xFFFFFF;
    }

    /**
     * Four 9x9 outlines of the drumstick (a quarter, half, three quarters and
     * all of it), built once from the current resource pack's food sprite.
     */
    private static boolean saturationTexture() {
        if (saturationTextureState != 0) {
            return saturationTextureState > 0;
        }
        saturationTextureState = -1;
        Minecraft minecraft = Minecraft.getInstance();
        Optional<Resource> resource = minecraft.getResourceManager().getResource(FOOD_SPRITE_FILE);
        if (resource.isEmpty()) {
            return false;
        }
        try (InputStream in = resource.get().open(); NativeImage source = NativeImage.read(in)) {
            if (source.getWidth() != 9 || source.getHeight() != 9) {
                return false;
            }
            NativeImage atlas = new NativeImage(36, 9, true);
            for (int quarters = 1; quarters <= 4; quarters++) {
                int firstColumn = 8 - 2 * quarters;
                for (int y = 0; y < 9; y++) {
                    for (int x = Math.max(firstColumn, 0); x < 9; x++) {
                        if (opaque(source, x, y) && (!opaque(source, x - 1, y) || !opaque(source, x + 1, y)
                                || !opaque(source, x, y - 1) || !opaque(source, x, y + 1))) {
                            atlas.setPixel((quarters - 1) * 9 + x, y, SATURATION_COLOR);
                        }
                    }
                }
            }
            minecraft.getTextureManager().register(SATURATION_TEXTURE, new DynamicTexture(() -> "AppleSkin saturation", atlas));
            saturationTextureState = 1;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean opaque(final NativeImage image, final int x, final int y) {
        return x >= 0 && y >= 0 && x < 9 && y < 9 && (image.getPixel(x, y) >>> 24) > 16;
    }

    // ---- Server sync ----------------------------------------------------------

    /** ClientPacketListener.handleCustomPayload: ours, or vanilla's "unknown payload" path. */
    public static void handlePayload(final ClientPacketListener listener, final CustomPacketPayload payload) {
        if (payload instanceof BrowserFoodPayload food) {
            LocalPlayer player = Minecraft.getInstance().player;
            if (player != null) {
                player.getFoodData().setSaturation(food.saturation());
                syncedPlayer = player;
                syncedExhaustion = food.exhaustion();
            }
            return;
        }
        listener.handleUnknownCustomPayload(payload);
    }

    // ---- Tooltips -------------------------------------------------------------

    /** ItemStack.getTooltipImage, on return: food values for food without a picture of its own. */
    public static Optional<TooltipComponent> tooltipImage(final Optional<TooltipComponent> vanilla, final ItemStack stack) {
        if (vanilla.isPresent() || !BrowserMods.APPLESKIN_TOOLTIP.get()) {
            return vanilla;
        }
        FoodProperties food = stack.get(DataComponents.FOOD);
        if (food == null || food.nutrition() <= 0 && food.saturation() <= 0.0F) {
            return vanilla;
        }
        return Optional.of(new FoodTooltip(food.nutrition(), food.saturation()));
    }

    /** ClientTooltipComponent.create(TooltipComponent), before vanilla's switch (which throws on anything it does not know). */
    public static boolean isOwnTooltip(final TooltipComponent component) {
        return component instanceof FoodTooltip;
    }

    public static ClientTooltipComponent clientTooltip(final TooltipComponent component) {
        return new ClientFoodTooltip((FoodTooltip) component);
    }

    public record FoodTooltip(int nutrition, float saturation) implements TooltipComponent {
    }

    /** Hunger shanks on the first row, saturation outlines on the second; long rows collapse to one icon and "x N". */
    static final class ClientFoodTooltip implements ClientTooltipComponent {
        private final int hungerIcons;
        private final int nutrition;
        private final float saturation;
        private final int saturationIcons;

        ClientFoodTooltip(final FoodTooltip tooltip) {
            this.nutrition = tooltip.nutrition();
            this.saturation = tooltip.saturation();
            this.hungerIcons = Mth.ceil(this.nutrition / 2.0F);
            this.saturationIcons = Mth.ceil(this.saturation / 2.0F);
        }

        @Override
        public int getHeight(final Font font) {
            return this.saturationIcons > 0 && saturationTexture() ? 22 : 12;
        }

        @Override
        public int getWidth(final Font font) {
            return Math.max(rowWidth(font, this.hungerIcons, this.nutrition / 2.0F), rowWidth(font, this.saturationIcons, this.saturation / 2.0F));
        }

        private static int rowWidth(final Font font, final int icons, final float value) {
            return icons > 10 ? 10 + font.width(count(value)) : icons * 9;
        }

        private static String count(final float value) {
            return value == (int) value ? "x" + (int) value : "x" + String.format(java.util.Locale.ROOT, "%.1f", value);
        }

        @Override
        public void extractImage(final Font font, final int x, final int y, final int w, final int h, final GuiGraphicsExtractor graphics) {
            if (this.hungerIcons > 10) {
                graphics.blitSprite(RenderPipelines.GUI_TEXTURED, FOOD_EMPTY, x, y, 9, 9);
                graphics.blitSprite(RenderPipelines.GUI_TEXTURED, FOOD_FULL, x, y, 9, 9);
                graphics.text(font, count(this.nutrition / 2.0F), x + 10, y + 1, 0xFFAAAAAA, true);
            } else {
                for (int i = 0; i < this.hungerIcons; i++) {
                    int ix = x + (this.hungerIcons - 1 - i) * 9;
                    graphics.blitSprite(RenderPipelines.GUI_TEXTURED, FOOD_EMPTY, ix, y, 9, 9);
                    graphics.blitSprite(RenderPipelines.GUI_TEXTURED, i * 2 + 1 < this.nutrition ? FOOD_FULL : FOOD_HALF, ix, y, 9, 9);
                }
            }
            if (this.saturationIcons <= 0 || !saturationTexture()) {
                return;
            }
            int sy = y + 10;
            if (this.saturationIcons > 10) {
                graphics.blit(RenderPipelines.GUI_TEXTURED, SATURATION_TEXTURE, x, sy, 27.0F, 0.0F, 9, 9, 36, 9);
                graphics.text(font, count(this.saturation / 2.0F), x + 10, sy + 1, 0xFFAAAAAA, true);
                return;
            }
            for (int i = 0; i < this.saturationIcons; i++) {
                float inIcon = Math.min(this.saturation - i * 2.0F, 2.0F);
                int quarters = Mth.clamp(Mth.ceil(inIcon / 0.5F), 1, 4);
                int ix = x + (this.saturationIcons - 1 - i) * 9;
                graphics.blit(RenderPipelines.GUI_TEXTURED, SATURATION_TEXTURE, ix, sy, (quarters - 1) * 9, 0.0F, 9, 9, 36, 9);
            }
        }
    }
}
