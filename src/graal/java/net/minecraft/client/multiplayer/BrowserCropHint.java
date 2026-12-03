package net.minecraft.client.multiplayer;

import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.network.chat.Component;
import net.minecraft.tags.BlockTags;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.BlockHitResult;

/**
 * Build 30: says why a seed did not go in. Since 26.x a crop needs light level 8
 * or more where it is planted ({@code CropBlock.hasSufficientLight}, block light
 * or sky light, whatever the time of day), so farmland under a roof, a tree or an
 * overhang silently refuses seeds while the next tile takes them. Pre-pass at
 * the start of {@code MultiPlayerGameMode.useItemOn}; the server still decides.
 */
public final class BrowserCropHint {
    private BrowserCropHint() {
    }

    public static void check(final LocalPlayer player, final InteractionHand hand, final BlockHitResult hit) {
        try {
            if (hit.getDirection() != Direction.UP) {
                return;
            }
            ItemStack stack = player.getItemInHand(hand);
            if (!(stack.getItem() instanceof BlockItem item)) {
                return;
            }
            Level level = player.level();
            BlockPos soil = hit.getBlockPos();
            if (!level.getBlockState(soil).is(BlockTags.SUPPORTS_CROPS)) {
                return;
            }
            BlockPos above = soil.above();
            if (!level.getBlockState(above).canBeReplaced() || level.getRawBrightness(above, 0) >= 8) {
                return;
            }
            BlockState crop = item.getBlock().defaultBlockState();
            if (crop.canSurvive(level, above)) {
                return; // not a light-needing crop (or the light is fine after all)
            }
            player.sendOverlayMessage(Component.translatable("mcweb.qol.too_dark_to_plant"));
        } catch (RuntimeException ignored) {
            // A hint only: never in the way of the click itself.
        }
    }
}
