package net.minecraft.world.level.levelgen;

import net.minecraft.util.KeyDispatchDataCodec;
import net.minecraft.world.level.biome.Climate;

/**
 * Biome sampling evaluates all six climate parameters at every quart of the
 * chunk (4x4 columns x 96 quarts). Continentalness, erosion and ridges are
 * flat-cached by the noise router, but temperature and vegetation are plain
 * {@code shifted_noise} with {@code y_scale} 0 and a constant {@code shift_y},
 * so their value depends on the column alone and vanilla recomputes the same
 * number 96 times per column.
 *
 * <p>{@link #wrap} (hooked onto {@code NoiseChunk.cachedClimateSampler}'s
 * return) gives those two a per-sampler column cache, but only when the
 * router's function provably ignores y: shifted noise with yScale 0, a
 * constant non-negative-zero shift_y (so {@code blockY * 0.0 + c} is the same
 * double for every y) and shifts built from ShiftA/ShiftB, constants and
 * cache markers. Anything else keeps vanilla's evaluation. The cached value is
 * the one vanilla's own call returns for that column, so results are
 * identical.</p>
 */
public final class BrowserClimateColumns {
    private BrowserClimateColumns() {
    }

    public static Climate.Sampler wrap(Climate.Sampler sampler, NoiseRouter noises) {
        boolean temperature = flat(noises.temperature(), 0);
        boolean humidity = flat(noises.vegetation(), 0);
        if (!temperature && !humidity) {
            return sampler;
        }
        return new Climate.Sampler(
                temperature ? new Column(sampler.temperature()) : sampler.temperature(),
                humidity ? new Column(sampler.humidity()) : sampler.humidity(),
                sampler.continentalness(), sampler.erosion(), sampler.depth(), sampler.weirdness(),
                sampler.spawnTarget());
    }

    /** True if f's value is a function of blockX and blockZ only. */
    static boolean flat(DensityFunction f, int depth) {
        if (depth > 16) {
            return false;
        }
        if (f instanceof DensityFunctions.MarkerOrMarked marker) {
            return flat(marker.wrapped(), depth + 1);
        }
        if (f instanceof DensityFunctions.HolderHolder holder) {
            return flat(holder.function().value(), depth + 1);
        }
        if (f instanceof DensityFunctions.Constant) {
            return true;
        }
        if (f.getClass() == DensityFunctions.ShiftA.class || f.getClass() == DensityFunctions.ShiftB.class) {
            return true;
        }
        if (f instanceof DensityFunctions.ShiftedNoise shifted) {
            return shifted.yScale() == 0.0
                    && shifted.shiftY() instanceof DensityFunctions.Constant constant
                    && Double.doubleToRawLongBits(constant.value()) != Double.doubleToRawLongBits(-0.0)
                    && flat(shifted.shiftX(), depth + 1)
                    && flat(shifted.shiftZ(), depth + 1);
        }
        return false;
    }

    /** 64-entry direct-mapped cache keyed on the exact (blockX, blockZ). */
    static final class Column implements DensityFunction {
        private final DensityFunction inner;
        private final int[] xs = new int[64];
        private final int[] zs = new int[64];
        private final double[] values = new double[64];
        private final boolean[] filled = new boolean[64];

        Column(DensityFunction inner) {
            this.inner = inner;
        }

        @Override
        public double compute(FunctionContext context) {
            int x = context.blockX();
            int z = context.blockZ();
            int i = (x >> 2 & 7) | (z >> 2 & 7) << 3;
            if (filled[i] && xs[i] == x && zs[i] == z) {
                return values[i];
            }
            double value = inner.compute(context);
            xs[i] = x;
            zs[i] = z;
            values[i] = value;
            filled[i] = true;
            return value;
        }

        @Override
        public void fillArray(double[] output, ContextProvider contextProvider) {
            contextProvider.fillAllDirectly(output, this);
        }

        @Override
        public DensityFunction mapChildren(Visitor visitor) {
            return new Column(visitor.apply(inner));
        }

        @Override
        public double minValue() {
            return inner.minValue();
        }

        @Override
        public double maxValue() {
            return inner.maxValue();
        }

        @Override
        public KeyDispatchDataCodec<? extends DensityFunction> codec() {
            return inner.codec();
        }
    }
}
