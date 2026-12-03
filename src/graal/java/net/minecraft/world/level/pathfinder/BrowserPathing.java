package net.minecraft.world.level.pathfinder;

import it.unimi.dsi.fastutil.ints.Int2ObjectMap;
import it.unimi.dsi.fastutil.longs.Long2ObjectMap;
import net.minecraft.core.BlockPos;
import net.minecraft.world.entity.Mob;

/**
 * MC-Web build 24: allocation-free bodies for the hot node-evaluator helpers used by mob pathfinding.
 * The idea comes from Lithium's ai.pathing work, but this is not Lithium's code. Lithium's per-section
 * "no dangerous neighbours" shortcut is NOT ported: it skips PathTypeCache reads, and the cache keeps
 * entries that can go stale, so skipping reads can change later results.
 *
 * <p>What vanilla 26.2 does, and what each helper does instead:
 * <ul>
 * <li>NodeEvaluator.getNode(III): {@code nodes.computeIfAbsent(Node.createHash(x, y, z), k -> new Node(x, y, z))}.
 *     This allocates a capturing lambda on every call. {@link #node} does get, then new Node + put on a miss.</li>
 * <li>WalkNodeEvaluator/FlyNodeEvaluator.getCachedPathType(III):
 *     {@code cache.computeIfAbsent(BlockPos.asLong(x, y, z), k -> this.getPathTypeOfMob(this.currentContext, x, y, z, this.mob))}.
 *     {@link #cachedPathTypeOfMob} does get, then getPathTypeOfMob + put on a miss.</li>
 * <li>SwimNodeEvaluator.getCachedBlockType(III): the same, but the lambda calls
 *     {@code this.getPathType(this.currentContext, x, y, z)}. See {@link #cachedPathType}.</li>
 * <li>WalkNodeEvaluator.getPathTypeOfMob: builds an EnumSet through getPathTypeWithinMobBB, then
 *     iterates it. {@link #pathTypeOfMob} inlines getPathTypeWithinMobBB and uses a long bit set.</li>
 * <li>WalkNodeEvaluator.getPathType(context, x, y, z):
 *     {@code getPathTypeStatic(context, new MutableBlockPos(x, y, z))}. getPathTypeStatic only reads the
 *     three coordinates, so {@link #walkPathType} is the same code on plain ints, without the
 *     MutableBlockPos.</li>
 * </ul>
 *
 * <p>Why these are exact (checked against the 26.2 jar; the pre-pass fingerprints each vanilla body):
 * <ul>
 * <li>The maps are the final fastutil Int2ObjectOpenHashMap / Long2ObjectOpenHashMap fields. In
 *     fastutil 8.5.18, {@code computeIfAbsent(k, f)} is {@code find(k)}; on a hit it returns the
 *     value; on a miss it checks {@code f.containsKey(k)} (true for a lambda), then calls
 *     {@code f.get(k)}, then {@code insert}. {@code get(k)} + {@code put(k, v)} does the same work,
 *     provided three things hold:
 *     <ul>
 *     <li>no value is ever null: Node is always new, and every getPathTypeOfMob/getPathType in the
 *         jar returns a constant or a member of an EnumSet;</li>
 *     <li>the computing call never touches the same map: these maps are only cleared and read
 *         through computeIfAbsent, in prepare(), done() and these methods;</li>
 *     <li>the default return value stays null: defaultReturnValue is never called on them.</li>
 *     </ul>
 *     Instance fields (currentContext, mob) are read at the same point as the lambda read them.</li>
 * <li>pathTypeOfMob makes the same virtual calls in the same order: getPathType, mob.blockPosition,
 *     canPassDoors, canOpenDoors, getPathfindingMalus. Short-circuits are the same. Iterating an
 *     EnumSet goes in ordinal order, which is also the order of the bit set. The set's size() is
 *     Long.bitCount of the same bits. getPathTypeWithinMobBB has no overrides in the jar.</li>
 * <li>walkPathType is getPathTypeStatic on ints. The switch arms match the bytecode's SwitchMap:
 *     OPEN, WATER, LAVA and WALKABLE map to OPEN, the next six types are listed below, and anything
 *     else goes to checkNeighbourBlocks(.., WALKABLE).</li>
 * </ul>
 * All PathTypeCache reads and writes (through PathfindingContext.getPathTypeFromState) happen with
 * the same arguments and in the same order as vanilla.
 */
public final class BrowserPathing {
    private static final PathType[] TYPES = PathType.values();
    private static final long FENCE = 1L << PathType.FENCE.ordinal();
    private static final long UNPASSABLE_RAIL = 1L << PathType.UNPASSABLE_RAIL.ordinal();

    static {
        if (TYPES.length > 64) {
            throw new IllegalStateException("BrowserPathing: PathType no longer fits a long bit set");
        }
    }

    private BrowserPathing() {
    }

    /** NodeEvaluator.getNode(III); {@code nodes} is the evaluator's own map. */
    public static Node node(Int2ObjectMap<Node> nodes, int x, int y, int z) {
        int hash = Node.createHash(x, y, z);
        Node node = nodes.get(hash);
        if (node == null) {
            node = new Node(x, y, z);
            nodes.put(hash, node);
        }
        return node;
    }

    /** WalkNodeEvaluator/FlyNodeEvaluator.getCachedPathType(III); {@code cache} is that class's own map. */
    public static PathType cachedPathTypeOfMob(NodeEvaluator self, Long2ObjectMap<PathType> cache, int x, int y, int z) {
        long key = BlockPos.asLong(x, y, z);
        PathType type = cache.get(key);
        if (type == null) {
            type = self.getPathTypeOfMob(self.currentContext, x, y, z, self.mob);
            cache.put(key, type);
        }
        return type;
    }

    /** SwimNodeEvaluator.getCachedBlockType(III); {@code cache} is its pathTypesByPosCache. */
    public static PathType cachedPathType(NodeEvaluator self, Long2ObjectMap<PathType> cache, int x, int y, int z) {
        long key = BlockPos.asLong(x, y, z);
        PathType type = cache.get(key);
        if (type == null) {
            type = self.getPathType(self.currentContext, x, y, z);
            cache.put(key, type);
        }
        return type;
    }

    /** WalkNodeEvaluator.getPathTypeOfMob, with getPathTypeWithinMobBB inlined and its EnumSet kept as bits. */
    public static PathType pathTypeOfMob(WalkNodeEvaluator self, PathfindingContext context, int x, int y, int z, Mob mob) {
        long blockTypes = 0L;
        for (int dx = 0; dx < self.entityWidth; dx++) {
            for (int dy = 0; dy < self.entityHeight; dy++) {
                for (int dz = 0; dz < self.entityDepth; dz++) {
                    int xx = dx + x;
                    int yy = dy + y;
                    int zz = dz + z;
                    PathType blockType = self.getPathType(context, xx, yy, zz);
                    BlockPos mobPosition = self.mob.blockPosition();
                    boolean canPassDoors = self.canPassDoors();
                    if (blockType == PathType.DOOR_WOOD_CLOSED && self.canOpenDoors() && canPassDoors) {
                        blockType = PathType.WALKABLE_DOOR;
                    }
                    if (blockType == PathType.DOOR_OPEN && !canPassDoors) {
                        blockType = PathType.BLOCKED;
                    }
                    if (blockType == PathType.RAIL
                            && self.getPathType(context, mobPosition.getX(), mobPosition.getY(), mobPosition.getZ()) != PathType.RAIL
                            && self.getPathType(context, mobPosition.getX(), mobPosition.getY() - 1, mobPosition.getZ()) != PathType.RAIL) {
                        blockType = PathType.UNPASSABLE_RAIL;
                    }
                    blockTypes |= 1L << blockType.ordinal(); // EnumSet.add (NPE on null, as vanilla)
                }
            }
        }
        if (Long.bitCount(blockTypes) == 1) {
            return TYPES[Long.numberOfTrailingZeros(blockTypes)];
        } else if ((blockTypes & FENCE) != 0L) {
            return PathType.FENCE;
        } else if ((blockTypes & UNPASSABLE_RAIL) != 0L) {
            return PathType.UNPASSABLE_RAIL;
        }
        PathType highestMalusPathTypeWithinBB = PathType.BLOCKED;
        float highestMalusWithinBB = mob.getPathfindingMalus(highestMalusPathTypeWithinBB);
        for (long rest = blockTypes; rest != 0L; rest &= rest - 1L) {
            PathType pathType = TYPES[Long.numberOfTrailingZeros(rest)];
            float malusForPathType = mob.getPathfindingMalus(pathType);
            if (malusForPathType < 0.0F) {
                return pathType;
            }
            if (malusForPathType >= highestMalusWithinBB) {
                highestMalusWithinBB = malusForPathType;
                highestMalusPathTypeWithinBB = pathType;
            }
        }
        PathType currentNodePathType = self.getPathType(context, x, y, z);
        boolean isLargeMob = self.entityWidth > 1;
        if (isLargeMob) {
            boolean isCurrentNodeCheaper = mob.getPathfindingMalus(currentNodePathType) < highestMalusWithinBB;
            boolean capMalusDueToCheapNode = isCurrentNodeCheaper && mob.getPathfindingMalus(PathType.BIG_MOBS_CLOSE_TO_DANGER) < highestMalusWithinBB;
            return capMalusDueToCheapNode ? PathType.BIG_MOBS_CLOSE_TO_DANGER : highestMalusPathTypeWithinBB;
        }
        return currentNodePathType == PathType.OPEN && highestMalusPathTypeWithinBB != PathType.OPEN && highestMalusWithinBB == 0.0F
                ? PathType.OPEN
                : highestMalusPathTypeWithinBB;
    }

    /** WalkNodeEvaluator.getPathType(context, x, y, z) = getPathTypeStatic(context, new MutableBlockPos(x, y, z)). */
    public static PathType walkPathType(PathfindingContext context, int x, int y, int z) {
        PathType blockPathType = context.getPathTypeFromState(x, y, z);
        if (blockPathType != PathType.OPEN || y < context.level().getMinY() + 1) {
            return blockPathType;
        }
        switch (context.getPathTypeFromState(x, y - 1, z)) {
            case OPEN:
            case WATER:
            case LAVA:
            case WALKABLE:
                return PathType.OPEN;
            case FIRE:
                return PathType.FIRE;
            case DAMAGING:
                return PathType.DAMAGING;
            case STICKY_HONEY:
                return PathType.STICKY_HONEY;
            case POWDER_SNOW:
                return PathType.ON_TOP_OF_POWDER_SNOW;
            case DAMAGE_CAUTIOUS:
                return PathType.DAMAGE_CAUTIOUS;
            case TRAPDOOR:
                return PathType.ON_TOP_OF_TRAPDOOR;
            default:
                return WalkNodeEvaluator.checkNeighbourBlocks(context, x, y, z, PathType.WALKABLE);
        }
    }
}
