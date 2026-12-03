package net.minecraft.world.level.levelgen;

import java.util.Objects;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;

/**
 * Exact port of {@code Aquifer.NoiseBasedAquifer.computeSubstance} (26.2).
 *
 * <p>Vanilla scans the 12 surrounding aquifer cells for every air/water voxel:
 * per cell an index computation, a cache read and three unpacks of the packed
 * location. The 12 cells only depend on the anchor cell, which changes about
 * once per 16x12x16 blocks, so their indices and unpacked centres are kept
 * here for the last anchor and only the distances are recomputed. The scan
 * order (x, then y, then z) and the {@code >=} insertion rule are vanilla's,
 * so equal distances pick the same cells. The barrier noise is cached in a
 * field with vanilla's NaN sentinel instead of a new MutableDouble per call.
 * The build swaps the method body for {@link #computeSubstance}.</p>
 */
public final class BrowserAquifer {
    private static final double FLOWING_UPDATE_SIMULARITY = similarity(100, 144);

    private int anchorX = Integer.MIN_VALUE;
    private int anchorY;
    private int anchorZ;
    private final int[] index = new int[12];
    private final int[] cx = new int[12];
    private final int[] cy = new int[12];
    private final int[] cz = new int[12];
    private double barrier;

    private static double similarity(int distanceSqr1, int distanceSqr2) {
        return 1.0 - (double) (distanceSqr2 - distanceSqr1) / 25.0;
    }

    private static boolean same(Aquifer.FluidStatus a, Aquifer.FluidStatus b) {
        return a == b || (a.fluidLevel() == b.fluidLevel() && Objects.equals(a.fluidType(), b.fluidType()));
    }

    private void load(Aquifer.NoiseBasedAquifer a, int xAnchor, int yAnchor, int zAnchor) {
        long[] locations = a.aquiferLocationCache;
        int k = 0;
        for (int x1 = 0; x1 <= 1; x1++) {
            for (int y1 = -1; y1 <= 1; y1++) {
                for (int z1 = 0; z1 <= 1; z1++) {
                    int gx = xAnchor + x1;
                    int gy = yAnchor + y1;
                    int gz = zAnchor + z1;
                    int i = ((gy - a.minGridY) * a.gridSizeZ + (gz - a.minGridZ)) * a.gridSizeX + (gx - a.minGridX);
                    long location = locations[i];
                    if (location == Long.MAX_VALUE) {
                        RandomSource random = a.positionalRandomFactory.at(gx, gy, gz);
                        location = BlockPos.asLong((gx << 4) + random.nextInt(10), gy * 12 + random.nextInt(9),
                                (gz << 4) + random.nextInt(10));
                        locations[i] = location;
                    }
                    index[k] = i;
                    cx[k] = BlockPos.getX(location);
                    cy[k] = BlockPos.getY(location);
                    cz[k] = BlockPos.getZ(location);
                    k++;
                }
            }
        }
        anchorX = xAnchor;
        anchorY = yAnchor;
        anchorZ = zAnchor;
    }

    public static BlockState computeSubstance(Aquifer.NoiseBasedAquifer a, DensityFunction.FunctionContext context,
            double density) {
        if (density > 0.0) {
            a.shouldScheduleFluidUpdate = false;
            return null;
        }
        int posX = context.blockX();
        int posY = context.blockY();
        int posZ = context.blockZ();
        Aquifer.FluidStatus globalFluid = a.globalFluidPicker.computeFluid(posX, posY, posZ);
        if (posY > a.skipSamplingAboveY) {
            a.shouldScheduleFluidUpdate = false;
            return globalFluid.at(posY);
        }
        if (globalFluid.at(posY).is(Blocks.LAVA)) {
            a.shouldScheduleFluidUpdate = false;
            return SharedConstants.DEBUG_DISABLE_FLUID_GENERATION ? Blocks.AIR.defaultBlockState()
                    : Blocks.LAVA.defaultBlockState();
        }
        BrowserAquifer s = a.mcweb$fast;
        if (s == null) {
            s = new BrowserAquifer();
            a.mcweb$fast = s;
        }
        int xAnchor = (posX + -5) >> 4;
        int yAnchor = Math.floorDiv(posY + 1, 12);
        int zAnchor = (posZ + -5) >> 4;
        if (xAnchor != s.anchorX || yAnchor != s.anchorY || zAnchor != s.anchorZ) {
            s.load(a, xAnchor, yAnchor, zAnchor);
        }
        int[] sx = s.cx;
        int[] sy = s.cy;
        int[] sz = s.cz;
        int[] si = s.index;
        int distanceSqr1 = Integer.MAX_VALUE;
        int distanceSqr2 = Integer.MAX_VALUE;
        int distanceSqr3 = Integer.MAX_VALUE;
        int distanceSqr4 = Integer.MAX_VALUE;
        int closestIndex1 = 0;
        int closestIndex2 = 0;
        int closestIndex3 = 0;
        int closestIndex4 = 0;
        for (int k = 0; k < 12; k++) {
            int dx = sx[k] - posX;
            int dy = sy[k] - posY;
            int dz = sz[k] - posZ;
            int newDistance = dx * dx + dy * dy + dz * dz;
            if (distanceSqr4 < newDistance) {
                continue;
            }
            int index = si[k];
            if (distanceSqr1 >= newDistance) {
                closestIndex4 = closestIndex3;
                closestIndex3 = closestIndex2;
                closestIndex2 = closestIndex1;
                closestIndex1 = index;
                distanceSqr4 = distanceSqr3;
                distanceSqr3 = distanceSqr2;
                distanceSqr2 = distanceSqr1;
                distanceSqr1 = newDistance;
            } else if (distanceSqr2 >= newDistance) {
                closestIndex4 = closestIndex3;
                closestIndex3 = closestIndex2;
                closestIndex2 = index;
                distanceSqr4 = distanceSqr3;
                distanceSqr3 = distanceSqr2;
                distanceSqr2 = newDistance;
            } else if (distanceSqr3 >= newDistance) {
                closestIndex4 = closestIndex3;
                closestIndex3 = index;
                distanceSqr4 = distanceSqr3;
                distanceSqr3 = newDistance;
            } else {
                closestIndex4 = index;
                distanceSqr4 = newDistance;
            }
        }
        Aquifer.FluidStatus closestStatus1 = a.getAquiferStatus(closestIndex1);
        double similarity12 = similarity(distanceSqr1, distanceSqr2);
        BlockState fluidState = closestStatus1.at(posY);
        BlockState actualFluidState = SharedConstants.DEBUG_DISABLE_FLUID_GENERATION ? Blocks.AIR.defaultBlockState()
                : fluidState;
        if (similarity12 <= 0.0) {
            if (similarity12 >= FLOWING_UPDATE_SIMULARITY) {
                Aquifer.FluidStatus closestStatus2 = a.getAquiferStatus(closestIndex2);
                a.shouldScheduleFluidUpdate = !same(closestStatus1, closestStatus2);
            } else {
                a.shouldScheduleFluidUpdate = false;
            }
            return actualFluidState;
        }
        if (fluidState.is(Blocks.WATER)
                && a.globalFluidPicker.computeFluid(posX, posY - 1, posZ).at(posY - 1).is(Blocks.LAVA)) {
            a.shouldScheduleFluidUpdate = true;
            return actualFluidState;
        }
        s.barrier = Double.NaN;
        Aquifer.FluidStatus closestStatus2 = a.getAquiferStatus(closestIndex2);
        double barrier12 = similarity12 * s.pressure(a, context, posY, closestStatus1, closestStatus2);
        if (density + barrier12 > 0.0) {
            a.shouldScheduleFluidUpdate = false;
            return null;
        }
        Aquifer.FluidStatus closestStatus3 = a.getAquiferStatus(closestIndex3);
        double similarity13 = similarity(distanceSqr1, distanceSqr3);
        if (similarity13 > 0.0) {
            double barrier13 = similarity12 * similarity13 * s.pressure(a, context, posY, closestStatus1, closestStatus3);
            if (density + barrier13 > 0.0) {
                a.shouldScheduleFluidUpdate = false;
                return null;
            }
        }
        double similarity23 = similarity(distanceSqr2, distanceSqr3);
        if (similarity23 > 0.0) {
            double barrier23 = similarity12 * similarity23 * s.pressure(a, context, posY, closestStatus2, closestStatus3);
            if (density + barrier23 > 0.0) {
                a.shouldScheduleFluidUpdate = false;
                return null;
            }
        }
        boolean mayFlow12 = !same(closestStatus1, closestStatus2);
        boolean mayFlow23 = similarity23 >= FLOWING_UPDATE_SIMULARITY && !same(closestStatus2, closestStatus3);
        boolean mayFlow13 = similarity13 >= FLOWING_UPDATE_SIMULARITY && !same(closestStatus1, closestStatus3);
        if (!mayFlow12 && !mayFlow23 && !mayFlow13) {
            a.shouldScheduleFluidUpdate = similarity13 >= FLOWING_UPDATE_SIMULARITY
                    && similarity(distanceSqr1, distanceSqr4) >= FLOWING_UPDATE_SIMULARITY
                    && !same(closestStatus1, a.getAquiferStatus(closestIndex4));
        } else {
            a.shouldScheduleFluidUpdate = true;
        }
        return actualFluidState;
    }

    private double pressure(Aquifer.NoiseBasedAquifer a, DensityFunction.FunctionContext context, int posY,
            Aquifer.FluidStatus statusClosest1, Aquifer.FluidStatus statusClosest2) {
        BlockState type1 = statusClosest1.at(posY);
        BlockState type2 = statusClosest2.at(posY);
        if (type1.is(Blocks.LAVA) && type2.is(Blocks.WATER) || type1.is(Blocks.WATER) && type2.is(Blocks.LAVA)) {
            return 2.0;
        }
        int level1 = statusClosest1.fluidLevel();
        int level2 = statusClosest2.fluidLevel();
        int fluidYDiff = Math.abs(level1 - level2);
        if (fluidYDiff == 0) {
            return 0.0;
        }
        double averageFluidY = 0.5 * (double) (level1 + level2);
        double howFarAboveAverageFluidPoint = (double) posY + 0.5 - averageFluidY;
        double baseValue = (double) fluidYDiff / 2.0;
        double distanceFromBarrierEdgeTowardsMiddle = baseValue - Math.abs(howFarAboveAverageFluidPoint);
        double gradient;
        if (howFarAboveAverageFluidPoint > 0.0) {
            double centerPoint = 0.0 + distanceFromBarrierEdgeTowardsMiddle;
            gradient = centerPoint > 0.0 ? centerPoint / 1.5 : centerPoint / 2.5;
        } else {
            double centerPoint = 3.0 + distanceFromBarrierEdgeTowardsMiddle;
            gradient = centerPoint > 0.0 ? centerPoint / 3.0 : centerPoint / 10.0;
        }
        double noiseValue;
        if (!(gradient < -2.0) && !(gradient > 2.0)) {
            double current = barrier;
            if (Double.isNaN(current)) {
                noiseValue = a.barrierNoise.compute(context);
                barrier = noiseValue;
            } else {
                noiseValue = current;
            }
        } else {
            noiseValue = 0.0;
        }
        return 2.0 * (noiseValue + gradient);
    }
}
