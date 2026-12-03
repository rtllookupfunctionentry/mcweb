package net.minecraft.world.level.biome;

import it.unimi.dsi.fastutil.ints.IntArrayList;
import java.util.ArrayList;
import java.util.List;

/**
 * Browser fast path for the biome lookup, {@code Climate.RTree.search}, which
 * runs for every 4x4x4 biome cell of every generated chunk and for the
 * stronghold biome searches (RTree search + node distance were ~10% of the
 * server Worker's self time).
 *
 * <p>The build replaces the body of {@code RTree.search(TargetPoint,
 * DistanceMetric)} with {@link #search}. Its only caller is {@code
 * ParameterList.findValueIndex(TargetPoint)}, which always passes the default
 * metric ({@code Node::distance}), so the metric argument is not needed. The
 * tree is flattened once into primitive arrays (bounds, children, leaf
 * values) and walked with the same recursion, the same child order and the
 * same strict comparisons as vanilla, so ties resolve the same way and the
 * chosen biome is identical; what goes away is the per-node interface call,
 * the Parameter record dereferences, the per-lookup {@code long[]} and the
 * {@code ThreadLocal} of the last result. That last result is kept per tree
 * here instead: each WasmGC realm runs one thread, so a per-thread slot and a
 * per-tree slot are the same thing.</p>
 *
 * <p>Build 24: a child's distance is only ever used in {@code min > d}, and
 * only when that holds is the value itself kept. Vanilla's distance is a sum
 * of seven squares, all {@code >= 0}, so once a partial sum reaches
 * {@code min} the comparison is already decided (false) and
 * {@link #distanceBelow} stops adding; when it does not stop it returns the
 * full sum. The squares are added in a different order (the dimensions that
 * usually settle it first), which gives the same number because the sum is
 * exact integer arithmetic: with every bound and target coordinate within
 * {@code 2^29} in magnitude (checked once per tree and once per lookup;
 * otherwise the full vanilla-order sum is used), each square is at most
 * {@code 2^60} and seven of them stay below {@code 2^63}, so nothing
 * overflows and the partial sums only grow. Same comparisons, same results,
 * same tie-breaking; fewer additions for the children that lose.</p>
 */
public final class BrowserClimate {
    private static final int DIMENSIONS = 7;
    /** Magnitude bound that keeps a seven-square sum below 2^63 (see the class comment). */
    private static final long LIMIT = 1L << 29;

    private BrowserClimate() {
    }

    private static final class Flat {
        final long[] min;
        final long[] max;
        final boolean[] leaf;
        final int[] first;
        final int[] count;
        final int[] children;
        final Object[] values;
        final long[] target = new long[DIMENSIONS];
        /** RTree.lastResult: the node index of the previous result, or -1. */
        int last = -1;
        /** The distance of the node the last {@link #searchSubTree} call returned. */
        long resultDistance;
        /** Every node bound is within LIMIT, so bounded partial sums cannot overflow. */
        boolean boundsSmall;

        Flat(int nodes, int childCount) {
            min = new long[nodes * DIMENSIONS];
            max = new long[nodes * DIMENSIONS];
            leaf = new boolean[nodes];
            first = new int[nodes];
            count = new int[nodes];
            children = new int[childCount];
            values = new Object[nodes];
        }
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    public static Object search(Climate.RTree tree, Climate.TargetPoint target) {
        Flat flat = (Flat) tree.mcwebFlat;
        if (flat == null) {
            flat = build(tree.root);
            tree.mcwebFlat = flat;
        }
        long[] t = flat.target;
        t[0] = target.temperature();
        t[1] = target.humidity();
        t[2] = target.continentalness();
        t[3] = target.erosion();
        t[4] = target.depth();
        t[5] = target.weirdness();
        t[6] = 0L;
        int result;
        if (flat.leaf[0]) {
            // Leaf.search returns the leaf itself.
            result = 0;
        } else {
            boolean bounded = flat.boundsSmall && small(t[0]) && small(t[1]) && small(t[2]) && small(t[3])
                    && small(t[4]) && small(t[5]);
            int candidate = flat.last;
            long min = candidate < 0 ? Long.MAX_VALUE : distance(flat, candidate, t);
            result = searchSubTree(flat, 0, t, candidate, min, bounded);
        }
        flat.last = result;
        return flat.values[result];
    }

    private static boolean small(long value) {
        return value <= LIMIT && value >= -LIMIT;
    }

    /** SubTree.search with the candidate's distance passed in (vanilla recomputes the same value). */
    private static int searchSubTree(Flat flat, int node, long[] t, int candidate, long candidateDistance,
            boolean bounded) {
        long min = candidateDistance;
        int best = candidate;
        int[] children = flat.children;
        for (int k = flat.first[node], end = k + flat.count[node]; k < end; k++) {
            int child = children[k];
            long d = bounded ? distanceBelow(flat, child, t, min) : distance(flat, child, t);
            if (min > d) {
                int found;
                long foundDistance;
                if (flat.leaf[child]) {
                    found = child;
                    foundDistance = d;
                } else {
                    found = searchSubTree(flat, child, t, best, min, bounded);
                    foundDistance = flat.resultDistance;
                }
                if (min > foundDistance) {
                    min = foundDistance;
                    best = found;
                }
            }
        }
        flat.resultDistance = min;
        return best;
    }

    /** Node.distance: the sum over the seven parameters of Mth.square(Parameter.distance(t[i])). */
    private static long distance(Flat flat, int node, long[] t) {
        long[] min = flat.min;
        long[] max = flat.max;
        int base = node * DIMENSIONS;
        long sum = 0L;
        for (int i = 0; i < DIMENSIONS; i++) {
            long value = t[i];
            long above = value - max[base + i];
            long below = min[base + i] - value;
            long d = above > 0L ? above : Math.max(below, 0L);
            sum += d * d;
        }
        return sum;
    }

    /**
     * {@link #distance} when it is below {@code bound}; otherwise some value
     * {@code >= bound} (a partial sum), which fails {@code bound > d} exactly as
     * the full sum would. Order: depth, continentalness, erosion, weirdness,
     * temperature, humidity, offset. Only used when no square can overflow.
     */
    private static long distanceBelow(Flat flat, int node, long[] t, long bound) {
        long[] min = flat.min;
        long[] max = flat.max;
        int base = node * DIMENSIONS;
        long sum = square(t[4], min[base + 4], max[base + 4]);
        if (sum >= bound) {
            return sum;
        }
        sum += square(t[2], min[base + 2], max[base + 2]);
        if (sum >= bound) {
            return sum;
        }
        sum += square(t[3], min[base + 3], max[base + 3]);
        if (sum >= bound) {
            return sum;
        }
        sum += square(t[5], min[base + 5], max[base + 5]);
        if (sum >= bound) {
            return sum;
        }
        sum += square(t[0], min[base], max[base]);
        if (sum >= bound) {
            return sum;
        }
        sum += square(t[1], min[base + 1], max[base + 1]);
        if (sum >= bound) {
            return sum;
        }
        return sum + square(t[6], min[base + 6], max[base + 6]);
    }

    /** Mth.square(Parameter.distance(value)) for the parameter [min, max]. */
    private static long square(long value, long min, long max) {
        long above = value - max;
        long below = min - value;
        long d = above > 0L ? above : Math.max(below, 0L);
        return d * d;
    }

    @SuppressWarnings("rawtypes")
    private static Flat build(Climate.RTree.Node root) {
        List<Climate.RTree.Node> nodes = new ArrayList<>();
        IntArrayList firsts = new IntArrayList();
        IntArrayList counts = new IntArrayList();
        IntArrayList children = new IntArrayList();
        nodes.add(root);
        // Breadth first, so each node's children get consecutive indices.
        for (int i = 0; i < nodes.size(); i++) {
            Climate.RTree.Node node = nodes.get(i);
            firsts.add(children.size());
            if (node instanceof Climate.RTree.SubTree subTree) {
                Climate.RTree.Node[] kids = subTree.children;
                counts.add(kids.length);
                for (Climate.RTree.Node kid : kids) {
                    children.add(nodes.size());
                    nodes.add(kid);
                }
            } else {
                counts.add(0);
            }
        }
        Flat flat = new Flat(nodes.size(), children.size());
        boolean boundsSmall = true;
        for (int i = 0; i < nodes.size(); i++) {
            Climate.RTree.Node node = nodes.get(i);
            Climate.Parameter[] space = node.parameterSpace;
            if (space.length != DIMENSIONS) {
                throw new IllegalStateException("biome tree node with " + space.length + " parameters");
            }
            for (int d = 0; d < DIMENSIONS; d++) {
                long lo = space[d].min();
                long hi = space[d].max();
                flat.min[i * DIMENSIONS + d] = lo;
                flat.max[i * DIMENSIONS + d] = hi;
                boundsSmall &= small(lo) && small(hi);
            }
            flat.first[i] = firsts.getInt(i);
            flat.count[i] = counts.getInt(i);
            if (node instanceof Climate.RTree.Leaf leaf) {
                flat.leaf[i] = true;
                flat.values[i] = leaf.value;
            } else if (!(node instanceof Climate.RTree.SubTree)) {
                throw new IllegalStateException("unknown biome tree node " + node.getClass().getName());
            }
        }
        flat.boundsSmall = boundsSmall;
        children.toArray(flat.children);
        return flat;
    }
}
