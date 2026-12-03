package net.minecraft.util.random;

import java.util.List;

/**
 * {@code WeightedList.contains} (26.2) as an indexed loop with an identity
 * check before equals. Same elements in the same order; equals is reflexive,
 * so an identical element answers true exactly as vanilla's equals would.
 * NaturalSpawner calls it for every spawn-position check. The build swaps
 * the method body.
 */
public final class BrowserWeighted {
    private BrowserWeighted() {
    }

    public static <E> boolean contains(WeightedList<E> list, E value) {
        List<Weighted<E>> items = list.items;
        for (int i = 0, n = items.size(); i < n; i++) {
            E v = items.get(i).value();
            if (v == value && v != null || v.equals(value)) {
                return true;
            }
        }
        return false;
    }
}
