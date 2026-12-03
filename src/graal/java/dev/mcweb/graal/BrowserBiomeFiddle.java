package dev.mcweb.graal;

import net.minecraft.util.LinearCongruentialGenerator;
import net.minecraft.util.Mth;

/**
 * Cached replacement for {@code BiomeManager.getFiddledDistance} (build 19).
 *
 * <p>{@code BiomeManager.getBiome} picks the nearest of the eight surrounding
 * quart-cell corners, each jittered by three "fiddle" offsets. Those offsets
 * depend only on the zoom seed and the corner, but vanilla recomputes all 24
 * of them (nine LCG steps per corner) on every call. Surface building, feature
 * placement, spawning and the client's biome blending call it for neighbouring
 * blocks, which share corners, so the offsets are cached here and only the
 * three squared distances are computed per call. The arithmetic and its order
 * are vanilla's, so results are bit-identical.</p>
 *
 * <p>BiomeManager.getBiome calls this instead of getFiddledDistance (call-site
 * swap in build.gradle). Each Wasm instance (page, server Worker) is single
 * threaded, so the plain arrays need no locking.</p>
 */
public final class BrowserBiomeFiddle {
    private static final int SIZE = 4096;
    private static final int MASK = SIZE - 1;
    private static final boolean[] valid = new boolean[SIZE];
    private static final long[] seeds = new long[SIZE];
    private static final int[] xs = new int[SIZE];
    private static final int[] ys = new int[SIZE];
    private static final int[] zs = new int[SIZE];
    private static final double[] fiddleX = new double[SIZE];
    private static final double[] fiddleY = new double[SIZE];
    private static final double[] fiddleZ = new double[SIZE];

    private BrowserBiomeFiddle() {
    }

    public static double distance(long seed, int xc, int yc, int zc, double xr, double yr, double zr) {
        int h = xc * 0x1F1F1F1F ^ yc * 0x5BD1E995 ^ zc * 0x27D4EB2D;
        h ^= h >>> 15;
        int i = h & MASK;
        if (!valid[i] || seeds[i] != seed || xs[i] != xc || ys[i] != yc || zs[i] != zc) {
            long r = LinearCongruentialGenerator.next(seed, (long) xc);
            r = LinearCongruentialGenerator.next(r, (long) yc);
            r = LinearCongruentialGenerator.next(r, (long) zc);
            r = LinearCongruentialGenerator.next(r, (long) xc);
            r = LinearCongruentialGenerator.next(r, (long) yc);
            r = LinearCongruentialGenerator.next(r, (long) zc);
            fiddleX[i] = fiddle(r);
            r = LinearCongruentialGenerator.next(r, seed);
            fiddleY[i] = fiddle(r);
            r = LinearCongruentialGenerator.next(r, seed);
            fiddleZ[i] = fiddle(r);
            seeds[i] = seed;
            xs[i] = xc;
            ys[i] = yc;
            zs[i] = zc;
            valid[i] = true;
        }
        return Mth.square(zr + fiddleZ[i]) + Mth.square(yr + fiddleY[i]) + Mth.square(xr + fiddleX[i]);
    }

    private static double fiddle(long r) {
        double uniform = (double) Math.floorMod(r >> 24, 1024) / 1024.0;
        return (uniform - 0.5) * 0.9;
    }
}
