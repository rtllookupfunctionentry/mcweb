package net.minecraft.world.level.levelgen;

import java.util.List;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import net.minecraft.world.level.levelgen.structure.TerrainAdjustment;
import net.minecraft.world.level.levelgen.structure.pools.JigsawJunction;

/**
 * Exact port of {@code Beardifier.compute} (26.2) over flat int arrays.
 *
 * <p>Vanilla walks the piece and junction lists with iterators, record and
 * box accessors and two enum switches per piece for every voxel inside the
 * affected box. Here each piece is eight ints (box, ground level, kind) built
 * once, and a piece whose contribution is exactly 0.0 is skipped before the
 * kernel/distance call: a beard term is 0.0 outside the 24-block kernel, a
 * bury term is 0.0 once the distance reaches 6 (clampedLerp returns its end
 * value at t &gt;= 1), and a NONE term is 0.0. The running sum starts at +0.0
 * and so can never be -0.0, which makes skipping a zero term exact. Terms are
 * added in vanilla's order. The build swaps the method body for
 * {@link #compute}.</p>
 */
public final class BrowserBeardifier {
    private static final int NONE = 0;
    private static final int BURY = 1;
    private static final int BEARD_THIN = 2;
    private static final int BEARD_BOX = 3;
    private static final int ENCAPSULATE = 4;

    private BrowserBeardifier() {
    }

    private static void flatten(Beardifier b) {
        List<Beardifier.Rigid> pieces = b.pieces;
        int[] p = new int[pieces.size() * 8];
        int i = 0;
        for (Beardifier.Rigid rigid : pieces) {
            BoundingBox box = rigid.box();
            TerrainAdjustment adjustment = rigid.terrainAdjustment();
            int kind;
            switch (adjustment) {
                case NONE -> kind = NONE;
                case BURY -> kind = BURY;
                case BEARD_THIN -> kind = BEARD_THIN;
                case BEARD_BOX -> kind = BEARD_BOX;
                case ENCAPSULATE -> kind = ENCAPSULATE;
                default -> throw new MatchException(null, null);
            }
            p[i] = box.minX();
            p[i + 1] = box.maxX();
            p[i + 2] = box.minZ();
            p[i + 3] = box.maxZ();
            p[i + 4] = box.minY();
            p[i + 5] = box.maxY();
            p[i + 6] = box.minY() + rigid.groundLevelDelta();
            p[i + 7] = kind;
            i += 8;
        }
        List<JigsawJunction> junctions = b.junctions;
        int[] j = new int[junctions.size() * 3];
        i = 0;
        for (JigsawJunction junction : junctions) {
            j[i] = junction.getSourceX();
            j[i + 1] = junction.getSourceGroundY();
            j[i + 2] = junction.getSourceZ();
            i += 3;
        }
        b.mcweb$junctions = j;
        b.mcweb$pieces = p;
    }

    public static double compute(Beardifier b, DensityFunction.FunctionContext context) {
        BoundingBox affected = b.affectedBox;
        if (affected == null) {
            return 0.0;
        }
        int blockX = context.blockX();
        int blockY = context.blockY();
        int blockZ = context.blockZ();
        if (!affected.isInside(blockX, blockY, blockZ)) {
            return 0.0;
        }
        int[] p = b.mcweb$pieces;
        if (p == null) {
            flatten(b);
            p = b.mcweb$pieces;
        }
        double noiseValue = 0.0;
        for (int i = 0, n = p.length; i < n; i += 8) {
            int kind = p[i + 7];
            if (kind == NONE) {
                continue;
            }
            int dx = Math.max(0, Math.max(p[i] - blockX, blockX - p[i + 1]));
            int dz = Math.max(0, Math.max(p[i + 2] - blockZ, blockZ - p[i + 3]));
            int groundY = p[i + 6];
            int dyToGround = blockY - groundY;
            if (kind == BURY) {
                if (dx >= 6 || dz >= 6 || dyToGround >= 12 || dyToGround <= -12) {
                    continue;
                }
                noiseValue += Beardifier.getBuryContribution((double) dx, (double) dyToGround / 2.0, (double) dz);
            } else if (kind == ENCAPSULATE) {
                int dy = Math.max(0, Math.max(p[i + 4] - blockY, blockY - p[i + 5]));
                if (dx >= 12 || dz >= 12 || dy >= 12) {
                    continue;
                }
                noiseValue += Beardifier.getBuryContribution((double) dx / 2.0, (double) dy / 2.0, (double) dz / 2.0)
                        * 0.8;
            } else {
                int dy = kind == BEARD_THIN ? dyToGround
                        : Math.max(0, Math.max(groundY - blockY, blockY - p[i + 5]));
                if (dx > 11 || dz > 11 || dy > 11 || dy < -12) {
                    continue;
                }
                noiseValue += Beardifier.getBeardContribution(dx, dy, dz, dyToGround) * 0.8;
            }
        }
        int[] j = b.mcweb$junctions;
        for (int i = 0, n = j.length; i < n; i += 3) {
            int dx = blockX - j[i];
            int dy = blockY - j[i + 1];
            int dz = blockZ - j[i + 2];
            if (dx > 11 || dx < -12 || dy > 11 || dy < -12 || dz > 11 || dz < -12) {
                continue;
            }
            noiseValue += Beardifier.getBeardContribution(dx, dy, dz, dy) * 0.4;
        }
        return noiseValue;
    }
}
