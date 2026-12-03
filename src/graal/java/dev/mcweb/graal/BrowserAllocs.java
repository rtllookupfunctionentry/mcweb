package dev.mcweb.graal;

import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap;
import java.util.BitSet;

/**
 * Allocation cuts ported from C2ME's opts-allocs module (build 19).
 *
 * <p>{@code OreFeature.doPlace} allocates a fresh {@code BitSet} for
 * every ore vein, hundreds per chunk. It calls this instead (call-site swap in
 * build.gradle) and gets a cleared, reused set of the same size: a new BitSet
 * is all zeroes, and so is a cleared one, so placement is unchanged. Each Wasm
 * instance is single-threaded and doPlace does not re-enter itself,
 * so one cached set per size is enough.</p>
 */
public final class BrowserAllocs {
    private static final Int2ObjectOpenHashMap<BitSet> BITSETS = new Int2ObjectOpenHashMap<>();

    private BrowserAllocs() {
    }

    /**
     * The map NBT reading fills for each compound (CompoundTag's loader calls
     * this instead of Maps.newHashMap; it only uses the Map interface).
     * Matches the open hash map new compounds already use.
     */
    public static java.util.Map<String, net.minecraft.nbt.Tag> newTagMap() {
        return new it.unimi.dsi.fastutil.objects.Object2ObjectOpenHashMap<>();
    }

    public static BitSet oreBitSet(int bits) {
        BitSet set = BITSETS.get(bits);
        if (set == null) {
            set = new BitSet(bits);
            if (BITSETS.size() < 256) {
                BITSETS.put(bits, set);
            }
            return set;
        }
        set.clear();
        return set;
    }
}
