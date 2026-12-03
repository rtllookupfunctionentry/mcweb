package dev.mcweb.graal;

import java.util.EnumSet;
import java.util.Map;
import net.minecraft.world.entity.ai.goal.Goal;
import net.minecraft.world.entity.ai.goal.WrappedGoal;

/**
 * GoalSelector's per-tick flag checks without iterators (build 19).
 *
 * <p>Every mob runs two goal selectors every tick, and for each candidate
 * goal vanilla walks its flag EnumSet with a fresh iterator (twice), then
 * clears finished locks through {@code entrySet().removeIf}, which builds an
 * iterator plus one entry object per lock. These visit the flags in ordinal
 * order, which is the order EnumSet and EnumMap iterate in, and make the same
 * calls, so results and side effects are unchanged. build.gradle swaps the two
 * private static methods' bodies and the removeIf call.</p>
 */
public final class BrowserGoals {
    private static final Goal.Flag[] FLAGS = Goal.Flag.values();

    private BrowserGoals() {
    }

    public static boolean containsAnyFlags(WrappedGoal goal, EnumSet<Goal.Flag> disabled) {
        EnumSet<Goal.Flag> flags = goal.getFlags();
        for (Goal.Flag flag : FLAGS) {
            if (flags.contains(flag) && disabled.contains(flag)) {
                return true;
            }
        }
        return false;
    }

    public static boolean canBeReplacedForAllFlags(WrappedGoal goal, Map<Goal.Flag, WrappedGoal> locked, WrappedGoal noGoal) {
        EnumSet<Goal.Flag> flags = goal.getFlags();
        for (Goal.Flag flag : FLAGS) {
            if (flags.contains(flag) && !locked.getOrDefault(flag, noGoal).canBeReplacedBy(goal)) {
                return false;
            }
        }
        return true;
    }

    public static void dropStoppedLocks(Map<Goal.Flag, WrappedGoal> locked) {
        if (locked.isEmpty()) {
            return;
        }
        for (Goal.Flag flag : FLAGS) {
            WrappedGoal goal = locked.get(flag);
            if (goal != null && !goal.isRunning()) {
                locked.remove(flag);
            }
        }
    }
}
