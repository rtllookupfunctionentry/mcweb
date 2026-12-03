package net.minecraft.world.level.levelgen;

/**
 * Exact ports of NoiseChunk's per-cell and per-voxel interpolator loops
 * (26.2): selectCellYZ, updateForY/X/Z and swapSlices.
 *
 * <p>Vanilla runs each as a for-each over an ArrayList (an iterator with
 * modCount checks and a cast per element) calling a private method per
 * interpolator; updateForZ does that for every voxel of every chunk. Here
 * the lists are snapshotted into arrays (re-snapshotted whenever a list has
 * grown; NoiseChunk only ever adds to them) and the lerps are inlined with
 * Mth.lerp's exact expression, {@code a + t * (b - a)}. Field updates happen
 * in vanilla's order. The build swaps the five method bodies.</p>
 */
public final class BrowserNoiseLoops {
    private BrowserNoiseLoops() {
    }

    private static NoiseChunk.NoiseInterpolator[] interpolators(NoiseChunk c) {
        NoiseChunk.NoiseInterpolator[] a = c.mcweb$interpolators;
        if (a == null || a.length != c.interpolators.size()) {
            a = c.interpolators.toArray(new NoiseChunk.NoiseInterpolator[0]);
            c.mcweb$interpolators = a;
        }
        return a;
    }

    private static NoiseChunk.CacheAllInCell[] cellCaches(NoiseChunk c) {
        NoiseChunk.CacheAllInCell[] a = c.mcweb$cellCaches;
        if (a == null || a.length != c.cellCaches.size()) {
            a = c.cellCaches.toArray(new NoiseChunk.CacheAllInCell[0]);
            c.mcweb$cellCaches = a;
        }
        return a;
    }

    public static void selectCellYZ(NoiseChunk c, int cellYIndex, int cellZIndex) {
        for (NoiseChunk.NoiseInterpolator i : interpolators(c)) {
            double[] s00 = i.slice0[cellZIndex];
            double[] s01 = i.slice0[cellZIndex + 1];
            double[] s10 = i.slice1[cellZIndex];
            double[] s11 = i.slice1[cellZIndex + 1];
            i.noise000 = s00[cellYIndex];
            i.noise001 = s01[cellYIndex];
            i.noise100 = s10[cellYIndex];
            i.noise101 = s11[cellYIndex];
            i.noise010 = s00[cellYIndex + 1];
            i.noise011 = s01[cellYIndex + 1];
            i.noise110 = s10[cellYIndex + 1];
            i.noise111 = s11[cellYIndex + 1];
        }
        c.fillingCell = true;
        c.cellStartBlockY = (cellYIndex + c.cellNoiseMinY) * c.cellHeight;
        c.cellStartBlockZ = (c.firstCellZ + cellZIndex) * c.cellWidth;
        c.arrayInterpolationCounter++;
        for (NoiseChunk.CacheAllInCell cellCache : cellCaches(c)) {
            cellCache.noiseFiller.fillArray(cellCache.values, c);
        }
        c.arrayInterpolationCounter++;
        c.fillingCell = false;
    }

    public static void updateForY(NoiseChunk c, int posY, double factorY) {
        c.inCellY = posY - c.cellStartBlockY;
        for (NoiseChunk.NoiseInterpolator i : interpolators(c)) {
            i.valueXZ00 = i.noise000 + factorY * (i.noise010 - i.noise000);
            i.valueXZ10 = i.noise100 + factorY * (i.noise110 - i.noise100);
            i.valueXZ01 = i.noise001 + factorY * (i.noise011 - i.noise001);
            i.valueXZ11 = i.noise101 + factorY * (i.noise111 - i.noise101);
        }
    }

    public static void updateForX(NoiseChunk c, int posX, double factorX) {
        c.inCellX = posX - c.cellStartBlockX;
        for (NoiseChunk.NoiseInterpolator i : interpolators(c)) {
            i.valueZ0 = i.valueXZ00 + factorX * (i.valueXZ10 - i.valueXZ00);
            i.valueZ1 = i.valueXZ01 + factorX * (i.valueXZ11 - i.valueXZ01);
        }
    }

    public static void updateForZ(NoiseChunk c, int posZ, double factorZ) {
        c.inCellZ = posZ - c.cellStartBlockZ;
        c.interpolationCounter++;
        for (NoiseChunk.NoiseInterpolator i : interpolators(c)) {
            i.value = i.valueZ0 + factorZ * (i.valueZ1 - i.valueZ0);
        }
    }

    public static void swapSlices(NoiseChunk c) {
        for (NoiseChunk.NoiseInterpolator i : interpolators(c)) {
            double[][] tmp = i.slice0;
            i.slice0 = i.slice1;
            i.slice1 = tmp;
        }
    }
}
