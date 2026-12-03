package net.minecraft.world.level.levelgen.placement;

import java.util.List;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.levelgen.feature.ConfiguredFeature;
import net.minecraft.world.level.levelgen.feature.FeatureCountTracker;

/**
 * Body of {@code PlacedFeature.placeWithContext} without the Stream chain
 * (build 19).
 *
 * <p>Vanilla folds every placement modifier into
 * {@code Stream.of(origin).flatMap(...)...forEach(place)}, so each feature in
 * each chunk built a pipeline of flatMap stages and sinks. A flatMap pushes
 * every element of each inner stream downstream with forEach, depth first, so
 * this nested forEach visits positions, and draws from the random source, in
 * exactly the same order. build.gradle replaces the method body with a call
 * here.</p>
 */
public final class BrowserPlacedFeature {
    private BrowserPlacedFeature() {
    }

    public static boolean place(PlacedFeature self, PlacementContext context, RandomSource random, BlockPos origin) {
        List<PlacementModifier> modifiers = self.placement();
        ConfiguredFeature<?, ?> feature = self.feature().value();
        boolean[] placed = new boolean[1];
        walk(modifiers, 0, context, random, origin, feature, placed);
        return placed[0];
    }

    private static void walk(List<PlacementModifier> modifiers, int index, PlacementContext context,
            RandomSource random, BlockPos pos, ConfiguredFeature<?, ?> feature, boolean[] placed) {
        if (index == modifiers.size()) {
            if (feature.place(context.getLevel(), context.generator(), random, pos)) {
                placed[0] = true;
                if (SharedConstants.DEBUG_FEATURE_COUNT) {
                    FeatureCountTracker.featurePlaced(context.getLevel().getLevel(), feature, context.topFeature());
                }
            }
            return;
        }
        PlacementModifier modifier = modifiers.get(index);
        // Build 22: the common modifiers without their per-position Stream.
        // PlacementFilter.getPositions is final (shouldPlace ? of(pos) : of()).
        // The three RepeatingPlacement classes do not override its
        // IntStream.range(0, count).mapToObj(i -> origin). InSquarePlacement
        // draws x then z and returns one position. Same draws, same order.
        if (modifier instanceof PlacementFilter filter) {
            if (filter.shouldPlace(context, random, pos)) {
                walk(modifiers, index + 1, context, random, pos, feature, placed);
            }
            return;
        }
        Class<?> type = modifier.getClass();
        if (type == CountPlacement.class || type == NoiseBasedCountPlacement.class
                || type == NoiseThresholdCountPlacement.class) {
            int count = ((RepeatingPlacement) modifier).count(random, pos);
            for (int i = 0; i < count; i++) {
                walk(modifiers, index + 1, context, random, pos, feature, placed);
            }
            return;
        }
        if (type == InSquarePlacement.class) {
            int x = random.nextInt(16) + pos.getX();
            int z = random.nextInt(16) + pos.getZ();
            walk(modifiers, index + 1, context, random, new BlockPos(x, pos.getY(), z), feature, placed);
            return;
        }
        // Their fields are made public by build.gradle's build 22 pre-pass.
        if (type == HeightRangePlacement.class) {
            HeightRangePlacement range = (HeightRangePlacement) modifier;
            walk(modifiers, index + 1, context, random, pos.atY(range.height.sample(random, context)), feature, placed);
            return;
        }
        if (type == HeightmapPlacement.class) {
            int x = pos.getX();
            int z = pos.getZ();
            int height = context.getHeight(((HeightmapPlacement) modifier).heightmap, x, z);
            if (height > context.getMinY()) {
                walk(modifiers, index + 1, context, random, new BlockPos(x, height, z), feature, placed);
            }
            return;
        }
        if (type == RandomOffsetPlacement.class) {
            RandomOffsetPlacement offset = (RandomOffsetPlacement) modifier;
            int x = pos.getX() + offset.xzSpread.sample(random);
            int y = pos.getY() + offset.ySpread.sample(random);
            int z = pos.getZ() + offset.xzSpread.sample(random);
            walk(modifiers, index + 1, context, random, new BlockPos(x, y, z), feature, placed);
            return;
        }
        modifier.getPositions(context, random, pos)
                .forEach(next -> walk(modifiers, index + 1, context, random, next, feature, placed));
    }
}
