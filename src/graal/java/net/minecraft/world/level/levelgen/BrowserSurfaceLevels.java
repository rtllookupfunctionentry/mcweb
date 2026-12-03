package net.minecraft.world.level.levelgen;

import it.unimi.dsi.fastutil.longs.Long2IntFunction;
import java.util.IdentityHashMap;
import net.minecraft.util.CubicSpline;
import net.minecraft.world.level.levelgen.synth.BlendedNoise;

/**
 * Shares {@link NoiseChunk}'s preliminary surface levels between chunks.
 *
 * <p>Vanilla: {@code NoiseChunk.preliminarySurfaceLevel(x, z)} rounds the
 * column to its quart corner and memoizes {@code computePreliminarySurfaceLevel}
 * (a {@code find_top_surface} search: up to ~50 evaluations of the
 * offset/factor density per column) in a map owned by that one NoiseChunk. Every
 * NoiseChunk starts empty, and every one of them needs a lot of columns: the
 * aquifer constructor takes the maximum over an 11 x 11 grid of quart columns
 * around the chunk, and the aquifer's fluid levels sample columns up to three
 * chunks away. The NoiseChunk built for each {@code getBaseHeight} column query
 * (structure starts, jigsaw pieces) does the whole 121-column grid for one
 * column of blocks. About 8% of the server's worldgen time went here,
 * recomputing columns other NoiseChunks had already computed.</p>
 *
 * <p>This helper: the {@code this::computePreliminarySurfaceLevel} function the
 * per-chunk map is filled from becomes a per-chunk object that first looks in a
 * table owned by the {@link RandomState} (direct mapped, 16384 columns; a miss
 * computes through the chunk's own vanilla method and stores the result). The
 * per-chunk map, the order of its calls and everything else stay vanilla.</p>
 *
 * <p>Why it is exact: the table is used only when the chunk's blender is empty
 * and the RandomState's preliminary-surface-level function passes
 * {@link #shareable}: built only from known pure node types, with no beardifier,
 * and every flat_cache / cache_2d marker in it wrapping a function of blockX and
 * blockZ alone ({@link #flat}: constants, shift_a / shift_b, shifted_noise with
 * y scale 0 and a constant shift_y that is not -0.0, the blend_alpha /
 * blend_offset constants an empty blender leaves in place, and arithmetic and
 * splines over those). The vanilla overworld function is find_top_surface over
 * cache_2d(factor) and cache_2d(offset), whose inputs are exactly such
 * functions. The function is only ever evaluated at quart-corner columns with
 * SinglePointContexts, so each of the chunk's wrappers answers what the bare
 * function answers: a FlatCache returns the value it computed at the same
 * column (at y 0, which the function ignores) whether or not the column lies
 * in the chunk's own grid; a Cache2D returns f(x, z) whatever column it saw
 * last; interpolators, cache_once and cell caches hand a SinglePointContext
 * straight to their function. So the value depends on the column and the
 * RandomState only, never on which NoiseChunk computes it, and a value another
 * NoiseChunk stored is the value this one would compute. Skipping a computation
 * only leaves this chunk's Cache2D wrappers holding a different last column,
 * which by the same argument changes no later value. No random draws are
 * involved.</p>
 */
public final class BrowserSurfaceLevels implements Long2IntFunction {
    private static final int BITS = 14;
    private static final int SIZE = 1 << BITS;
    private static final int MASK = SIZE - 1;
    /** Stored in {@code RandomState.mcweb$surfaceLevels} when its function is not shareable. */
    private static final Object NOT_SHAREABLE = new Object();

    private final NoiseChunk chunk;
    /** The RandomState's shared table, or null when this chunk keeps vanilla's per-chunk computation. */
    private final Table table;

    private static final class Table {
        final long[] keys = new long[SIZE];
        final int[] values = new int[SIZE];
        final boolean[] filled = new boolean[SIZE];
    }

    private BrowserSurfaceLevels(NoiseChunk chunk, Table table) {
        this.chunk = chunk;
        this.table = table;
    }

    /**
     * Called from the NoiseChunk constructor right after it stores its wrapped
     * {@code preliminarySurfaceLevel} (before the aquifer, the first user).
     */
    public static void attach(NoiseChunk chunk, RandomState randomState) {
        Table table = null;
        if (chunk.blender.isEmpty()) {
            Object shared = randomState.mcweb$surfaceLevels;
            if (shared == null) {
                shared = shareable(randomState.router().preliminarySurfaceLevel(), 0, new IdentityHashMap<>())
                        ? new Table() : NOT_SHAREABLE;
                randomState.mcweb$surfaceLevels = shared;
            }
            if (shared instanceof Table existing) {
                table = existing;
            }
        }
        chunk.mcweb$surfaceLevels = new BrowserSurfaceLevels(chunk, table);
    }

    /** Replaces the {@code this::computePreliminarySurfaceLevel} lambda in {@code preliminarySurfaceLevel(II)}. */
    public static Long2IntFunction function(NoiseChunk chunk) {
        BrowserSurfaceLevels levels = chunk.mcweb$surfaceLevels;
        return levels != null ? levels : new BrowserSurfaceLevels(chunk, null);
    }

    @Override
    public int get(long key) {
        Table t = table;
        if (t == null) {
            return chunk.computePreliminarySurfaceLevel(key);
        }
        int h = ((int) key >> 2) * 0x9E3779B1 + ((int) (key >> 32) >> 2) * 0x7FEB352D;
        int slot = (h ^ (h >>> 16)) & MASK;
        if (t.filled[slot] && t.keys[slot] == key) {
            return t.values[slot];
        }
        int value = chunk.computePreliminarySurfaceLevel(key);
        t.keys[slot] = key;
        t.values[slot] = value;
        t.filled[slot] = true;
        return value;
    }

    /** Pure node types only, no beardifier, and every flat_cache / cache_2d wraps a {@link #flat} function. */
    static boolean shareable(DensityFunction f, int depth, IdentityHashMap<DensityFunction, Boolean> seen) {
        if (depth > 256) {
            return false;
        }
        Boolean known = seen.get(f);
        if (known != null) {
            return known;
        }
        boolean ok;
        Class<?> c = f.getClass();
        if (f instanceof DensityFunctions.HolderHolder holder) {
            ok = shareable(holder.function().value(), depth + 1, seen);
        } else if (c == DensityFunctions.Marker.class) {
            DensityFunctions.Marker marker = (DensityFunctions.Marker) f;
            DensityFunctions.Marker.Type type = marker.type();
            ok = (type != DensityFunctions.Marker.Type.FlatCache && type != DensityFunctions.Marker.Type.Cache2D
                    || flat(marker.wrapped(), depth + 1)) && shareable(marker.wrapped(), depth + 1, seen);
        } else if (c == DensityFunctions.Ap2.class) {
            DensityFunctions.Ap2 ap2 = (DensityFunctions.Ap2) f;
            ok = shareable(ap2.argument1(), depth + 1, seen) && shareable(ap2.argument2(), depth + 1, seen);
        } else if (c == DensityFunctions.MulOrAdd.class) {
            ok = shareable(((DensityFunctions.MulOrAdd) f).input(), depth + 1, seen);
        } else if (c == DensityFunctions.Mapped.class) {
            ok = shareable(((DensityFunctions.Mapped) f).input(), depth + 1, seen);
        } else if (c == DensityFunctions.Clamp.class) {
            ok = shareable(((DensityFunctions.Clamp) f).input(), depth + 1, seen);
        } else if (c == DensityFunctions.RangeChoice.class) {
            DensityFunctions.RangeChoice range = (DensityFunctions.RangeChoice) f;
            ok = shareable(range.input(), depth + 1, seen) && shareable(range.whenInRange(), depth + 1, seen)
                    && shareable(range.whenOutOfRange(), depth + 1, seen);
        } else if (c == DensityFunctions.FindTopSurface.class) {
            DensityFunctions.FindTopSurface top = (DensityFunctions.FindTopSurface) f;
            ok = shareable(top.density(), depth + 1, seen) && shareable(top.upperBound(), depth + 1, seen);
        } else if (c == DensityFunctions.ShiftedNoise.class) {
            DensityFunctions.ShiftedNoise shifted = (DensityFunctions.ShiftedNoise) f;
            ok = shareable(shifted.shiftX(), depth + 1, seen) && shareable(shifted.shiftY(), depth + 1, seen)
                    && shareable(shifted.shiftZ(), depth + 1, seen);
        } else if (c == DensityFunctions.Spline.class) {
            ok = splineShareable(((DensityFunctions.Spline) f).spline(), depth + 1, seen);
        } else {
            ok = c == DensityFunctions.Constant.class || c == DensityFunctions.YClampedGradient.class
                    || c == DensityFunctions.Noise.class || c == DensityFunctions.Shift.class
                    || c == DensityFunctions.ShiftA.class || c == DensityFunctions.ShiftB.class
                    || c == DensityFunctions.BlendAlpha.class || c == DensityFunctions.BlendOffset.class
                    || c == BlendedNoise.class;
        }
        seen.put(f, ok);
        return ok;
    }

    private static boolean splineShareable(CubicSpline<DensityFunctions.Spline.Coordinate> spline, int depth,
            IdentityHashMap<DensityFunction, Boolean> seen) {
        if (spline instanceof CubicSpline.Multipoint<DensityFunctions.Spline.Coordinate> point) {
            if (depth > 256 || !shareable(point.coordinate().function(), depth + 1, seen)) {
                return false;
            }
            for (CubicSpline<DensityFunctions.Spline.Coordinate> value : point.values()) {
                if (!splineShareable(value, depth + 1, seen)) {
                    return false;
                }
            }
            return true;
        }
        return spline instanceof CubicSpline.Constant;
    }

    /** True if f's value is a function of blockX and blockZ alone (with an empty blender). */
    static boolean flat(DensityFunction f, int depth) {
        if (depth > 256) {
            return false;
        }
        Class<?> c = f.getClass();
        if (f instanceof DensityFunctions.HolderHolder holder) {
            return flat(holder.function().value(), depth + 1);
        }
        if (c == DensityFunctions.Marker.class) {
            return flat(((DensityFunctions.Marker) f).wrapped(), depth + 1);
        }
        if (c == DensityFunctions.Constant.class || c == DensityFunctions.ShiftA.class
                || c == DensityFunctions.ShiftB.class || c == DensityFunctions.BlendAlpha.class
                || c == DensityFunctions.BlendOffset.class) {
            return true;
        }
        if (c == DensityFunctions.ShiftedNoise.class) {
            DensityFunctions.ShiftedNoise shifted = (DensityFunctions.ShiftedNoise) f;
            return shifted.yScale() == 0.0
                    && shifted.shiftY() instanceof DensityFunctions.Constant constant
                    && Double.doubleToRawLongBits(constant.value()) != Double.doubleToRawLongBits(-0.0)
                    && flat(shifted.shiftX(), depth + 1)
                    && flat(shifted.shiftZ(), depth + 1);
        }
        if (c == DensityFunctions.Ap2.class) {
            DensityFunctions.Ap2 ap2 = (DensityFunctions.Ap2) f;
            return flat(ap2.argument1(), depth + 1) && flat(ap2.argument2(), depth + 1);
        }
        if (c == DensityFunctions.MulOrAdd.class) {
            return flat(((DensityFunctions.MulOrAdd) f).input(), depth + 1);
        }
        if (c == DensityFunctions.Mapped.class) {
            return flat(((DensityFunctions.Mapped) f).input(), depth + 1);
        }
        if (c == DensityFunctions.Clamp.class) {
            return flat(((DensityFunctions.Clamp) f).input(), depth + 1);
        }
        if (c == DensityFunctions.RangeChoice.class) {
            DensityFunctions.RangeChoice range = (DensityFunctions.RangeChoice) f;
            return flat(range.input(), depth + 1) && flat(range.whenInRange(), depth + 1)
                    && flat(range.whenOutOfRange(), depth + 1);
        }
        if (c == DensityFunctions.Spline.class) {
            return splineFlat(((DensityFunctions.Spline) f).spline(), depth + 1);
        }
        return false;
    }

    private static boolean splineFlat(CubicSpline<DensityFunctions.Spline.Coordinate> spline, int depth) {
        if (spline instanceof CubicSpline.Multipoint<DensityFunctions.Spline.Coordinate> point) {
            if (depth > 256 || !flat(point.coordinate().function(), depth + 1)) {
                return false;
            }
            for (CubicSpline<DensityFunctions.Spline.Coordinate> value : point.values()) {
                if (!splineFlat(value, depth + 1)) {
                    return false;
                }
            }
            return true;
        }
        return spline instanceof CubicSpline.Constant;
    }
}
