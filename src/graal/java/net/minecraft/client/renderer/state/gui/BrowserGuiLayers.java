package net.minecraft.client.renderer.state.gui;

import java.util.List;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import org.jspecify.annotations.Nullable;

/**
 * Build 29: GuiRenderState's layer search with a bounding box per layer.
 *
 * <p>Each new HUD or screen element looks for the highest layer holding something
 * it overlaps, and vanilla checks every element of every layer on the way down
 * ({@code navigateToAboveHighestElementWithIntersectingBounds}). Each layer
 * ({@code GuiRenderState.Node}) now also keeps the box around everything added to
 * it (build.gradle adds {@code mcweb$x0..mcweb$any} and calls {@link #grow} from
 * the four Node.add* methods), so a layer the new element can't touch is passed
 * over in one test. Same answer as vanilla: {@link ScreenRectangle#intersects} is
 * a strict overlap test, so anything that overlaps an element also overlaps the
 * box around it, and layers that might hit still run vanilla's element checks.</p>
 */
public final class BrowserGuiLayers {
    private BrowserGuiLayers() {
    }

    public static void grow(final GuiRenderState.Node node, final ScreenArea area) {
        ScreenRectangle bounds = area.bounds();
        if (bounds == null) {
            return;
        }
        int left = bounds.left();
        int top = bounds.top();
        int right = bounds.right();
        int bottom = bounds.bottom();
        if (!node.mcweb$any) {
            node.mcweb$any = true;
            node.mcweb$x0 = left;
            node.mcweb$y0 = top;
            node.mcweb$x1 = right;
            node.mcweb$y1 = bottom;
            return;
        }
        node.mcweb$x0 = Math.min(node.mcweb$x0, left);
        node.mcweb$y0 = Math.min(node.mcweb$y0, top);
        node.mcweb$x1 = Math.max(node.mcweb$x1, right);
        node.mcweb$y1 = Math.max(node.mcweb$y1, bottom);
    }

    /** GuiRenderState.navigateToAboveHighestElementWithIntersectingBounds, with the box test first. */
    public static void navigate(final GuiRenderState state, final ScreenRectangle bounds) {
        GuiRenderState.Node node = state.strata.getLast();
        while (node.up != null) {
            node = node.up;
        }
        boolean found = false;
        while (!found) {
            found = mayIntersect(node, bounds)
                    && (hasIntersection(bounds, node.elementStates)
                    || hasIntersection(bounds, node.itemStates)
                    || hasIntersection(bounds, node.textStates)
                    || hasIntersection(bounds, node.picturesInPictureStates));
            if (node.parent == null) {
                break;
            }
            if (!found) {
                node = node.parent;
            }
        }
        state.current = node;
        if (found) {
            state.up();
        }
    }

    private static boolean mayIntersect(final GuiRenderState.Node node, final ScreenRectangle bounds) {
        return node.mcweb$any
                && node.mcweb$x0 < bounds.right() && node.mcweb$x1 > bounds.left()
                && node.mcweb$y0 < bounds.bottom() && node.mcweb$y1 > bounds.top();
    }

    /** GuiRenderState.hasIntersection. */
    private static boolean hasIntersection(final ScreenRectangle bounds, @Nullable final List<? extends ScreenArea> states) {
        if (states != null) {
            for (ScreenArea area : states) {
                ScreenRectangle existingBounds = area.bounds();
                if (existingBounds != null && existingBounds.intersects(bounds)) {
                    return true;
                }
            }
        }
        return false;
    }
}
