package net.minecraft.world.level.levelgen;

import java.util.IdentityHashMap;
import net.minecraft.world.level.levelgen.synth.BlendedNoise;

/**
 * Skips the repeated walks of shared density-function subtrees while a
 * {@link NoiseChunk} wraps its noise router.
 *
 * <p>Vanilla: the constructor and {@code cachedClimateSampler} call
 * {@code mapAll(this::wrap)} on the router fields (and on the final-density
 * wrapper). {@code mapAll}'s RecursiveVisitor rebuilds every node bottom-up
 * ({@code wrap(input.mapChildren(this))}) and does not remember what it has
 * already visited, so a node reached through several parents (the registry
 * functions behind {@code HolderHolder}: continents, erosion, ridges, offset,
 * factor, depth, sloped cheese, ...) is rebuilt and re-hashed once per path.
 * {@code wrap} is {@code wrapped.computeIfAbsent(key, this::wrapNew)} on a
 * HashMap whose keys are the rebuilt records, so every repeat walk ends in
 * deep structural {@code hashCode}/{@code equals} calls that hit an entry the
 * first walk stored. That was about 9% of the server's worldgen time: every
 * NoiseChunk (one per chunk, plus one per {@code getBaseHeight} column query
 * from structures and jigsaw pieces) rebuilt the whole tree.</p>
 *
 * <p>This helper: {@code NoiseChunk}'s eight {@code this::wrap} visitors are
 * replaced by the chunk's one {@code BrowserWrapMemo} (its {@link #apply} is
 * exactly {@code wrap}), and {@code RecursiveVisitor.apply} calls
 * {@link #recursiveApply}. For this visitor that remembers, per chunk, which
 * result each input node (by identity) produced, and returns it when the same
 * node object is reached again. Any other visitor takes the vanilla line.</p>
 *
 * <p>Why it is exact: for the node classes listed in {@link #memoizable},
 * {@code mapChildren} builds an object whose {@code equals}/{@code hashCode}
 * depend only on the identity or value of its children's results and on the
 * node's own final fields (records, {@code Spline} with its structural equals
 * over arrays it passes through unchanged, and simple functions that return
 * themselves). By induction from the leaves, re-walking such a node after its
 * first walk rebuilds keys equal to ones already in {@code wrapped}, so every
 * {@code wrap} on the way is a hit, {@code wrapNew} never runs, nothing is
 * added to the interpolator or cell-cache lists, and the walk returns the very
 * object the first walk returned. Returning that object directly is the same
 * result with the same side effects (none). A node is only remembered when it
 * and everything under it is of those classes; a subtree holding anything else
 * (the chunk's own cache wrappers, whose inner function the compiled-density
 * install replaces, or unknown classes from mods) is walked the vanilla way
 * every time. The map only grows, so a hit can never be stale.</p>
 */
public final class BrowserWrapMemo implements DensityFunction.Visitor {
    private final NoiseChunk chunk;
    private final IdentityHashMap<DensityFunction, DensityFunction> done = new IdentityHashMap<>();
    /** Set when the subtree being walked holds a node that is not remembered. */
    private boolean opaque;

    private BrowserWrapMemo(NoiseChunk chunk) {
        this.chunk = chunk;
    }

    /** Replaces NoiseChunk's {@code this::wrap} lambda: the chunk's single memoizing visitor. */
    public static DensityFunction.Visitor visitor(NoiseChunk chunk) {
        BrowserWrapMemo memo = chunk.mcweb$wrapMemo;
        if (memo == null) {
            memo = new BrowserWrapMemo(chunk);
            chunk.mcweb$wrapMemo = memo;
        }
        return memo;
    }

    /** NoiseChunk.wrap, as the lambda did. */
    @Override
    public DensityFunction apply(DensityFunction function) {
        return chunk.wrap(function);
    }

    /** The lambda's visitNoise was the Visitor default: the noise itself. */
    @Override
    public DensityFunction.NoiseHolder visitNoise(DensityFunction.NoiseHolder noise) {
        return noise;
    }

    /** Body of {@code DensityFunction$1RecursiveVisitor.apply(input)}; vanilla is the last line. */
    public static DensityFunction recursiveApply(DensityFunction.Visitor recursive, DensityFunction.Visitor visitor,
            DensityFunction input) {
        if (visitor instanceof BrowserWrapMemo memo) {
            return memo.walk(recursive, input);
        }
        return visitor.apply(input.mapChildren(recursive));
    }

    private DensityFunction walk(DensityFunction.Visitor recursive, DensityFunction input) {
        DensityFunction known = done.get(input);
        if (known != null) {
            return known;
        }
        boolean outer = opaque;
        opaque = false;
        DensityFunction result = chunk.wrap(input.mapChildren(recursive));
        boolean skip = opaque || !memoizable(input);
        if (!skip) {
            done.put(input, result);
        }
        opaque = outer || skip;
        return result;
    }

    /**
     * Vanilla node classes whose {@code mapChildren} result is equal whenever the
     * children's results are identical: the DensityFunctions records (component
     * equality), {@code Spline} (equals over the spline, whose point and
     * derivative arrays mapCoordinates passes through), and simple functions whose
     * {@code mapChildren} returns {@code this}.
     */
    static boolean memoizable(DensityFunction f) {
        Class<?> c = f.getClass();
        return c == DensityFunctions.HolderHolder.class
                || c == DensityFunctions.Marker.class
                || c == DensityFunctions.Ap2.class
                || c == DensityFunctions.MulOrAdd.class
                || c == DensityFunctions.Mapped.class
                || c == DensityFunctions.Clamp.class
                || c == DensityFunctions.RangeChoice.class
                || c == DensityFunctions.IntervalSelect.class
                || c == DensityFunctions.FindTopSurface.class
                || c == DensityFunctions.Noise.class
                || c == DensityFunctions.ShiftedNoise.class
                || c == DensityFunctions.Shift.class
                || c == DensityFunctions.ShiftA.class
                || c == DensityFunctions.ShiftB.class
                || c == DensityFunctions.Spline.class
                || c == DensityFunctions.Constant.class
                || c == DensityFunctions.YClampedGradient.class
                || c == DensityFunctions.BlendAlpha.class
                || c == DensityFunctions.BlendOffset.class
                || c == DensityFunctions.BeardifierMarker.class
                || c == DensityFunctions.EndIslandDensityFunction.class
                || c == BlendedNoise.class;
    }
}
