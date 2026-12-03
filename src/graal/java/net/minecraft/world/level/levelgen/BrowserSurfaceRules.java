package net.minecraft.world.level.levelgen;

import net.minecraft.world.level.block.state.BlockState;

/**
 * Body of {@code SurfaceRules.SequenceRule.tryApply}, run for every surface
 * block of every chunk: the same first-match walk over an array the build
 * copies from the rule's (immutable) list in its constructor, instead of an
 * iterator object per call. Follows C2ME's c2me-opts-allocs
 * (MixinMaterialRulesSequenceBlockStateRule), MIT, (c) 2021-2026 ishland.
 */
public final class BrowserSurfaceRules {
    private BrowserSurfaceRules() {
    }

    public static BlockState sequence(SurfaceRules.SurfaceRule[] rules, int x, int y, int z) {
        for (SurfaceRules.SurfaceRule rule : rules) {
            BlockState state = rule.tryApply(x, y, z);
            if (state != null) {
                return state;
            }
        }
        return null;
    }
}
