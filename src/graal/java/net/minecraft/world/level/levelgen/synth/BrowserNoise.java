package net.minecraft.world.level.levelgen.synth;

/**
 * Browser fast path for vanilla Perlin noise, the largest single cost of
 * terrain generation in the server Worker (ImprovedNoise.sampleAndLerp and
 * PerlinNoise.getValue were ~23% of its self time).
 *
 * <p>The build replaces the bodies of {@code ImprovedNoise.noise(DDDDD)},
 * {@code ImprovedNoise.sampleAndLerp} and {@code PerlinNoise.getValue(DDDDD)}
 * with calls here. The maths is vanilla 26.2's with its helper calls
 * ({@code p()}, {@code gradDot}, {@code SimplexNoise.dot}, {@code Mth.floor},
 * {@code smoothstep}, {@code lerp3}, {@code PerlinNoise.wrap}) written out
 * inline, the 16x3 gradient table flattened into one array, and the octave
 * amplitudes read from a plain {@code double[]} instead of a {@code
 * DoubleList} interface call. Every value goes through the same IEEE
 * operations in the same order as vanilla, so the results are bit-identical
 * and terrain is unchanged.
 *
 * <p>The inlined sampler follows C2ME's c2me-opts-math
 * (MixinPerlinNoiseSampler / MixinOctavePerlinNoiseSampler), MIT License,
 * Copyright (c) 2021-2026 ishland.
 */
public final class BrowserNoise {
    /** SimplexNoise.GRADIENT, four doubles per entry (the fourth is padding). */
    private static final double[] GRADIENT = flatGradient();

    private BrowserNoise() {
    }

    private static double[] flatGradient() {
        int[][] gradient = SimplexNoise.GRADIENT;
        double[] flat = new double[16 * 4];
        for (int i = 0; i < 16; i++) {
            flat[i * 4] = gradient[i][0];
            flat[i * 4 + 1] = gradient[i][1];
            flat[i * 4 + 2] = gradient[i][2];
        }
        return flat;
    }

    /** ImprovedNoise.noise(x, y, z, yScale, yFudge). */
    public static double noise(ImprovedNoise noise, double x, double y, double z, double yScale, double yFudge) {
        double px = x + noise.xo;
        double py = y + noise.yo;
        double pz = z + noise.zo;
        int xf = (int) Math.floor(px);
        int yf = (int) Math.floor(py);
        int zf = (int) Math.floor(pz);
        double xr = px - xf;
        double yr = py - yf;
        double zr = pz - zf;
        double yrFudge;
        if (yScale != 0.0) {
            double fudgeLimit = yFudge >= 0.0 && yFudge < yr ? yFudge : yr;
            yrFudge = (int) Math.floor(fudgeLimit / yScale + 1.0000000116860974E-7) * yScale;
        } else {
            yrFudge = 0.0;
        }
        return sampleAndLerp(noise.p, xf, yf, zf, xr, yr - yrFudge, zr, yr);
    }

    /** ImprovedNoise.sampleAndLerp(x, y, z, xr, yr, zr, yrOriginal). */
    public static double sampleAndLerp(
            byte[] p, int x, int y, int z, double xr, double yr, double zr, double yrOriginal) {
        final int x0 = p[x & 0xFF] & 0xFF;
        final int x1 = p[(x + 1) & 0xFF] & 0xFF;
        final int xy00 = p[(x0 + y) & 0xFF] & 0xFF;
        final int xy01 = p[(x0 + y + 1) & 0xFF] & 0xFF;
        final int xy10 = p[(x1 + y) & 0xFF] & 0xFF;
        final int xy11 = p[(x1 + y + 1) & 0xFF] & 0xFF;
        final int g000 = (p[(xy00 + z) & 0xFF] & 15) << 2;
        final int g100 = (p[(xy10 + z) & 0xFF] & 15) << 2;
        final int g010 = (p[(xy01 + z) & 0xFF] & 15) << 2;
        final int g110 = (p[(xy11 + z) & 0xFF] & 15) << 2;
        final int g001 = (p[(xy00 + z + 1) & 0xFF] & 15) << 2;
        final int g101 = (p[(xy10 + z + 1) & 0xFF] & 15) << 2;
        final int g011 = (p[(xy01 + z + 1) & 0xFF] & 15) << 2;
        final int g111 = (p[(xy11 + z + 1) & 0xFF] & 15) << 2;
        final double[] g = GRADIENT;
        final double xr1 = xr - 1.0;
        final double yr1 = yr - 1.0;
        final double zr1 = zr - 1.0;
        final double d000 = g[g000] * xr + g[g000 + 1] * yr + g[g000 + 2] * zr;
        final double d100 = g[g100] * xr1 + g[g100 + 1] * yr + g[g100 + 2] * zr;
        final double d010 = g[g010] * xr + g[g010 + 1] * yr1 + g[g010 + 2] * zr;
        final double d110 = g[g110] * xr1 + g[g110 + 1] * yr1 + g[g110 + 2] * zr;
        final double d001 = g[g001] * xr + g[g001 + 1] * yr + g[g001 + 2] * zr1;
        final double d101 = g[g101] * xr1 + g[g101 + 1] * yr + g[g101 + 2] * zr1;
        final double d011 = g[g011] * xr + g[g011 + 1] * yr1 + g[g011 + 2] * zr1;
        final double d111 = g[g111] * xr1 + g[g111 + 1] * yr1 + g[g111 + 2] * zr1;
        // Mth.smoothstep(t) = t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
        final double xa = xr * xr * xr * (xr * (xr * 6.0 - 15.0) + 10.0);
        final double ya = yrOriginal * yrOriginal * yrOriginal * (yrOriginal * (yrOriginal * 6.0 - 15.0) + 10.0);
        final double za = zr * zr * zr * (zr * (zr * 6.0 - 15.0) + 10.0);
        // Mth.lerp3 = lerp(za, lerp2(xa, ya, d000, d100, d010, d110), lerp2(xa, ya, d001, d101, d011, d111)),
        // lerp2 = lerp(ya, lerp(xa, x00, x10), lerp(xa, x01, x11)), lerp(t, a, b) = a + t * (b - a).
        final double x00 = d000 + xa * (d100 - d000);
        final double x10 = d010 + xa * (d110 - d010);
        final double x01 = d001 + xa * (d101 - d001);
        final double x11 = d011 + xa * (d111 - d011);
        final double near = x00 + ya * (x10 - x00);
        final double far = x01 + ya * (x11 - x01);
        return near + za * (far - near);
    }

    /** PerlinNoise.getValue(x, y, z, yScale, yFudge). */
    public static double perlin(
            ImprovedNoise[] levels, double[] amplitudes, double lowestFreqInputFactor,
            double lowestFreqValueFactor, double x, double y, double z, double yScale, double yFudge) {
        double value = 0.0;
        double inputFactor = lowestFreqInputFactor;
        double valueFactor = lowestFreqValueFactor;
        for (int i = 0; i < levels.length; i++) {
            ImprovedNoise level = levels[i];
            if (level != null) {
                double sample = noise(level, wrap(x * inputFactor), wrap(y * inputFactor),
                        wrap(z * inputFactor), yScale * inputFactor, yFudge * inputFactor);
                value += amplitudes[i] * sample * valueFactor;
            }
            inputFactor *= 2.0;
            valueFactor /= 2.0;
        }
        return value;
    }

    /** PerlinNoise.wrap, with Mth.lfloor inlined. */
    private static double wrap(double value) {
        return value - (long) Math.floor(value / 3.3554432E7 + 0.5) * 3.3554432E7;
    }
}
