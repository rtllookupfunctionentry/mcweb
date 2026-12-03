package dev.mcweb.graal;

import net.minecraft.core.SectionPos;

/**
 * Bodies for the build-height methods build.gradle adds to Level,
 * ChunkAccess and WorldGenRegion (Lithium world.inline_height, widened;
 * build 19).
 *
 * <p>Vanilla answers every bounds check and section index through
 * {@code LevelHeightAccessor} default methods, each of which calls
 * {@code getMinY()} and {@code getHeight()} through the interface; on a Level
 * those go through {@code dimensionType()} and its Holder, on a chunk through
 * its height accessor. Every getBlockState, setBlockState, getFluidState and
 * chunk section lookup pays that chain. The patched classes cache the two
 * numbers in fields when they are constructed (a level's dimension type and a
 * chunk's height accessor are final) and answer with these, which repeat the
 * default methods' arithmetic exactly.</p>
 */
public final class BrowserHeights {
    private BrowserHeights() {
    }

    public static int maxY(int minY, int height) {
        return minY + height - 1;
    }

    public static int minSectionY(int minY, int height) {
        return SectionPos.blockToSectionCoord(minY);
    }

    public static int maxSectionY(int minY, int height) {
        return SectionPos.blockToSectionCoord(minY + height - 1);
    }

    public static int sectionsCount(int minY, int height) {
        return maxSectionY(minY, height) - minSectionY(minY, height) + 1;
    }

    public static boolean inside(int minY, int height, int y) {
        return y >= minY && y <= minY + height - 1;
    }

    public static boolean outside(int minY, int height, int y) {
        return y < minY || y > minY + height - 1;
    }

    public static int sectionIndex(int minY, int height, int y) {
        return SectionPos.blockToSectionCoord(y) - SectionPos.blockToSectionCoord(minY);
    }

    public static int sectionIndexFromSectionY(int minY, int height, int sectionY) {
        return sectionY - SectionPos.blockToSectionCoord(minY);
    }

    public static int sectionYFromSectionIndex(int minY, int height, int index) {
        return index + SectionPos.blockToSectionCoord(minY);
    }
}
