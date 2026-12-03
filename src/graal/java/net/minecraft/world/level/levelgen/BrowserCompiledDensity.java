package net.minecraft.world.level.levelgen;

import net.minecraft.util.KeyDispatchDataCodec;

/**
 * Pre-compiled terrain formulas (the idea of C2ME's density-function
 * compiler, MIT, but generated at build time instead of at run time, which
 * WasmGC cannot do).
 *
 * <p>Vanilla evaluates the overworld's noise router as a tree of a few
 * hundred small objects, one interface call per node per sample. The build
 * walks that tree once ({@link BrowserDensityWalker}) and writes straight-line
 * Java for each region ({@link BrowserDensityCode}). Each {@link NoiseChunk}
 * hands its freshly wrapped router to {@link #install}: the live tree is
 * walked the same way and must match the generated token streams exactly
 * (node kinds, every constant's bits, wrapper types). Only then are the
 * router fields and the wrappers' inner functions swapped for compiled ones,
 * which call the live wrappers, noises and splines in vanilla's order with
 * vanilla's arithmetic, so the values are bit-identical. Anything else (data
 * packs, blending with old chunks) keeps the vanilla tree.</p>
 */
public final class BrowserCompiledDensity implements DensityFunction {
    private static boolean disabled;
    private static int installed;
    private static int mismatched;

    private final int region;
    private final Object[] slots;
    private final DensityFunction original;

    private BrowserCompiledDensity(int region, Object[] slots, DensityFunction original) {
        this.region = region;
        this.slots = slots;
        this.original = original;
    }

    /** Called from the NoiseChunk constructor on {@code randomState.router().mapAll(this::wrap)}. */
    public static NoiseRouter install(NoiseRouter wrapped, NoiseChunk chunk) {
        if (disabled) {
            return wrapped;
        }
        try {
            BrowserDensityWalker walk = new BrowserDensityWalker(wrapped);
            if (!BrowserDensityCode.matches(walk.ops, walk.nums)) {
                if (mismatched++ == 0) {
                    dev.mcweb.graal.webgpu.BrowserGpu.reportProgress("density:compiled=off (router differs)");
                }
                return wrapped;
            }
            DensityFunction[] fields = BrowserDensityWalker.fields(wrapped);
            DensityFunction[] out = fields.clone();
            for (int region = 0; region < walk.roots.size(); region++) {
                if (!BrowserDensityCode.compiled(region)) {
                    continue;
                }
                BrowserCompiledDensity compiled = new BrowserCompiledDensity(region, walk.slots.get(region),
                        walk.roots.get(region));
                if (region < BrowserDensityWalker.ROOTS) {
                    out[region] = compiled;
                } else {
                    setInner(walk.owners.get(region), compiled);
                }
            }
            chunk.mcwebFields = fields;
            chunk.mcwebCompiled = out;
            if (installed++ == 0) {
                dev.mcweb.graal.webgpu.BrowserGpu.reportProgress(
                        "density:compiled=on regions=" + walk.roots.size());
            }
            return BrowserDensityWalker.router(out);
        } catch (Throwable failure) {
            disabled = true;
            dev.mcweb.graal.webgpu.BrowserGpu.reportProgress("density:compiled=off " + failure);
            return wrapped;
        }
    }

    /** The compiled twin of a router field mapped again through the same chunk (its climate sampler). */
    public static DensityFunction swap(DensityFunction function, NoiseChunk chunk) {
        DensityFunction[] fields = chunk.mcwebFields;
        if (fields != null) {
            for (int i = 0; i < fields.length; i++) {
                if (fields[i] == function) {
                    return chunk.mcwebCompiled[i];
                }
            }
        }
        return function;
    }

    private static void setInner(DensityFunction owner, DensityFunction compiled) {
        if (owner instanceof NoiseChunk.NoiseInterpolator interpolator) {
            interpolator.noiseFiller = compiled;
        } else if (owner instanceof NoiseChunk.FlatCache flat) {
            flat.noiseFiller = compiled;
        } else if (owner instanceof NoiseChunk.Cache2D cache) {
            cache.function = compiled;
        } else if (owner instanceof NoiseChunk.CacheOnce cache) {
            cache.function = compiled;
        } else if (owner instanceof NoiseChunk.CacheAllInCell cache) {
            cache.noiseFiller = compiled;
        }
        // Any other wrapper (blending) keeps its vanilla inner function.
    }

    @Override
    public double compute(FunctionContext context) {
        return BrowserDensityCode.eval(region, slots, context);
    }

    @Override
    public void fillArray(double[] output, ContextProvider contextProvider) {
        contextProvider.fillAllDirectly(output, this);
    }

    @Override
    public DensityFunction mapChildren(Visitor visitor) {
        return this;
    }

    @Override
    public double minValue() {
        return original.minValue();
    }

    @Override
    public double maxValue() {
        return original.maxValue();
    }

    @Override
    public KeyDispatchDataCodec<? extends DensityFunction> codec() {
        return original.codec();
    }
}
