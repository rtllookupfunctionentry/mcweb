package net.minecraft.world.level.levelgen;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.IdentityHashMap;
import java.util.List;
import net.minecraft.world.level.levelgen.synth.BlendedNoise;

/**
 * Flattens a {@link NoiseChunk}'s wrapped noise router into per-region token
 * streams. Shared, unchanged, by the build-time generator
 * ({@code tools/dfc/BrowserDensityGen.java}, which turns the streams into
 * {@link BrowserDensityCode}) and by {@link BrowserCompiledDensity} at run
 * time, which checks a live router against the streams the code was generated
 * from before it uses any of it.
 *
 * <p>A region is a router field or the function inside one of the chunk's
 * cache/interpolation wrappers. Inside a region, arithmetic nodes are inlined;
 * wrappers, splines and anything unknown stay calls into the live object, so
 * every cache and interpolator keeps working exactly as vanilla's.</p>
 */
public final class BrowserDensityWalker {
    public static final int ROOTS = 15;

    public static final int OP_MARKER = 1;   // type ordinal, region; slot
    public static final int OP_CONST = 2;    // num
    public static final int OP_AP2 = 3;      // type ordinal; num for MIN/MAX bound; 2 children
    public static final int OP_PURE = 4;     // class; slot; child
    public static final int OP_RANGE = 5;    // 2 nums; 3 children
    public static final int OP_INTERVAL = 6; // thresholds, functions; nums; input + functions
    public static final int OP_SHIFTED = 7;  // 2 nums; slot (holder); 3 children
    public static final int OP_NOISE = 8;    // 2 nums; slot (holder)
    public static final int OP_LEAF = 9;     // class; slot
    public static final int OP_OPAQUE = 10;  // slot

    public static final int PURE_MUL_OR_ADD = 0;
    public static final int PURE_MAPPED = 1;
    public static final int PURE_CLAMP = 2;

    public static final int LEAF_Y_GRADIENT = 0;
    public static final int LEAF_SHIFT = 1;
    public static final int LEAF_SHIFT_A = 2;
    public static final int LEAF_SHIFT_B = 3;
    public static final int LEAF_BLENDED = 4;

    /** Region roots: the 15 router fields, then wrapped functions in discovery order. */
    public final List<DensityFunction> roots = new ArrayList<>();
    /** The wrapper owning each region past the router fields (null for router fields). */
    public final List<DensityFunction> owners = new ArrayList<>();
    public final List<int[]> ops = new ArrayList<>();
    public final List<long[]> nums = new ArrayList<>();
    public final List<Object[]> slots = new ArrayList<>();

    private final IdentityHashMap<DensityFunction, Integer> regionOf = new IdentityHashMap<>();
    private int[] op = new int[256];
    private int opCount;
    private long[] num = new long[64];
    private int numCount;
    private Object[] slot = new Object[64];
    private int slotCount;

    public static DensityFunction[] fields(NoiseRouter router) {
        return new DensityFunction[] {router.barrierNoise(), router.fluidLevelFloodednessNoise(),
                router.fluidLevelSpreadNoise(), router.lavaNoise(), router.temperature(), router.vegetation(),
                router.continents(), router.erosion(), router.depth(), router.ridges(),
                router.preliminarySurfaceLevel(), router.finalDensity(), router.veinToggle(), router.veinRidged(),
                router.veinGap()};
    }

    public static NoiseRouter router(DensityFunction[] f) {
        return new NoiseRouter(f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8], f[9], f[10], f[11], f[12],
                f[13], f[14]);
    }

    public BrowserDensityWalker(NoiseRouter router) {
        for (DensityFunction field : fields(router)) {
            roots.add(field);
            owners.add(null);
        }
        for (int region = 0; region < roots.size(); region++) {
            opCount = 0;
            numCount = 0;
            slotCount = 0;
            node(roots.get(region));
            ops.add(Arrays.copyOf(op, opCount));
            nums.add(Arrays.copyOf(num, numCount));
            slots.add(Arrays.copyOf(slot, slotCount));
        }
    }

    /** True when a region's top node is worth compiling (not a single call or constant). */
    public static boolean composite(int[] ops) {
        int top = ops[0];
        return top == OP_AP2 || top == OP_PURE || top == OP_RANGE || top == OP_INTERVAL || top == OP_SHIFTED
                || top == OP_NOISE;
    }

    private void node(DensityFunction f) {
        if (f instanceof DensityFunctions.MarkerOrMarked marker) {
            Integer region = regionOf.get(f);
            if (region == null) {
                region = roots.size();
                regionOf.put(f, region);
                roots.add(marker.wrapped());
                owners.add(f);
            }
            op(OP_MARKER);
            op(marker.type().ordinal());
            op(region);
            slot(f);
        } else if (f instanceof DensityFunctions.Constant constant) {
            op(OP_CONST);
            num(constant.value());
        } else if (f instanceof DensityFunctions.Ap2 ap2) {
            DensityFunctions.TwoArgumentSimpleFunction.Type type = ap2.type();
            op(OP_AP2);
            op(type.ordinal());
            if (type == DensityFunctions.TwoArgumentSimpleFunction.Type.MIN) {
                num(ap2.argument2().minValue());
            } else if (type == DensityFunctions.TwoArgumentSimpleFunction.Type.MAX) {
                num(ap2.argument2().maxValue());
            }
            node(ap2.argument1());
            node(ap2.argument2());
        } else if (f.getClass() == DensityFunctions.MulOrAdd.class) {
            pure(PURE_MUL_OR_ADD, f, ((DensityFunctions.MulOrAdd) f).input());
        } else if (f.getClass() == DensityFunctions.Mapped.class) {
            pure(PURE_MAPPED, f, ((DensityFunctions.Mapped) f).input());
        } else if (f.getClass() == DensityFunctions.Clamp.class) {
            pure(PURE_CLAMP, f, ((DensityFunctions.Clamp) f).input());
        } else if (f instanceof DensityFunctions.RangeChoice range) {
            op(OP_RANGE);
            num(range.minInclusive());
            num(range.maxExclusive());
            node(range.input());
            node(range.whenInRange());
            node(range.whenOutOfRange());
        } else if (f instanceof DensityFunctions.IntervalSelect select) {
            int thresholds = select.thresholds().size();
            op(OP_INTERVAL);
            op(thresholds);
            op(select.functions().size());
            for (int i = 0; i < thresholds; i++) {
                num(select.thresholds().getDouble(i));
            }
            node(select.input());
            for (DensityFunction function : select.functions()) {
                node(function);
            }
        } else if (f instanceof DensityFunctions.ShiftedNoise shifted) {
            op(OP_SHIFTED);
            num(shifted.xzScale());
            num(shifted.yScale());
            slot(shifted.noise());
            node(shifted.shiftX());
            node(shifted.shiftY());
            node(shifted.shiftZ());
        } else if (f instanceof DensityFunctions.Noise noise) {
            op(OP_NOISE);
            num(noise.xzScale());
            num(noise.yScale());
            slot(noise.noise());
        } else if (f.getClass() == DensityFunctions.YClampedGradient.class) {
            leaf(LEAF_Y_GRADIENT, f);
        } else if (f.getClass() == DensityFunctions.Shift.class) {
            leaf(LEAF_SHIFT, f);
        } else if (f.getClass() == DensityFunctions.ShiftA.class) {
            leaf(LEAF_SHIFT_A, f);
        } else if (f.getClass() == DensityFunctions.ShiftB.class) {
            leaf(LEAF_SHIFT_B, f);
        } else if (f.getClass() == BlendedNoise.class) {
            leaf(LEAF_BLENDED, f);
        } else {
            op(OP_OPAQUE);
            slot(f);
        }
    }

    private void pure(int kind, DensityFunction f, DensityFunction input) {
        op(OP_PURE);
        op(kind);
        slot(f);
        node(input);
    }

    private void leaf(int kind, DensityFunction f) {
        op(OP_LEAF);
        op(kind);
        slot(f);
    }

    private void op(int value) {
        if (opCount == op.length) {
            op = Arrays.copyOf(op, opCount * 2);
        }
        op[opCount++] = value;
    }

    private void num(double value) {
        if (numCount == num.length) {
            num = Arrays.copyOf(num, numCount * 2);
        }
        num[numCount++] = Double.doubleToRawLongBits(value);
    }

    private void slot(Object value) {
        if (slotCount == slot.length) {
            slot = Arrays.copyOf(slot, slotCount * 2);
        }
        slot[slotCount++] = value;
    }
}
