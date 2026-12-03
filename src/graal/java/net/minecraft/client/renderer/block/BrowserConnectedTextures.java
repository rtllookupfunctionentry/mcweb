package net.minecraft.client.renderer.block;

import com.mojang.blaze3d.platform.NativeImage;
import com.mojang.serialization.MapCodec;
import it.unimi.dsi.fastutil.longs.Long2ObjectOpenHashMap;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Optional;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.geom.builders.UVPair;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.renderer.texture.AbstractTexture;
import net.minecraft.client.renderer.texture.SpriteContents;
import net.minecraft.client.renderer.texture.TextureAtlas;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;
import net.minecraft.client.renderer.texture.atlas.SpriteResourceLoader;
import net.minecraft.client.renderer.texture.atlas.SpriteSource;
import net.minecraft.client.resources.metadata.animation.FrameSize;
import net.minecraft.client.resources.model.geometry.BakedQuad;
import net.minecraft.client.resources.model.sprite.Material;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.resources.Identifier;
import net.minecraft.server.packs.resources.Resource;
import net.minecraft.server.packs.resources.ResourceManager;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.CrossCollisionBlock;
import net.minecraft.world.level.block.IronBarsBlock;
import net.minecraft.world.level.block.TransparentBlock;
import net.minecraft.world.level.block.state.BlockState;
import org.joml.Vector3f;
import org.joml.Vector3fc;
import org.jspecify.annotations.Nullable;

/**
 * Connected glass (build 30, on by default, Options > Mods... > Connected Glass):
 * glass, the sixteen stained glasses, tinted glass and every glass pane drop the
 * frame between neighbouring blocks of the same kind, as connected-texture
 * packs draw it.
 *
 * <p>No textures ship with it. When the block atlas loads, four variants of each
 * glass texture are generated from whichever texture is loaded (vanilla's or a
 * resource pack's) and stitched in beside it: frame open left and right, open
 * top and bottom, open all round, and open all round but the corners. At mesh
 * time every quad that uses a glass texture is cut into its texture quarters,
 * and each quarter takes the variant its two outer edges and their diagonal
 * call for (the "compact" connected-texture method).</p>
 *
 * <p>The cut quads live in a stand-in model part, cached per base part and
 * connection mask, which vanilla's ModelBlockRenderer (pre-pass after
 * collectParts) and fast terrain (registered as a model like any other) both
 * draw unchanged. A neighbour connects when it is the same block and its own
 * face in that direction shows, that is, the block in front of it is not the
 * same block.</p>
 *
 * <p>Glass panes stacked on the same pane (build 31) also lose the top and
 * bottom edge strips where the pane above or below covers them, so a stack
 * reads as one sheet.</p>
 */
public final class BrowserConnectedTextures {
    /** The option; read at mesh time, so a change takes effect with the chunk rebuild it triggers. */
    public static volatile boolean enabled = true;

    private static final String[] COLORS = {"white", "orange", "magenta", "light_blue", "yellow", "lime", "pink",
            "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"};
    private static final String[] TEXTURES = textures();
    /** Variants per texture: 0 open left/right (u), 1 open top/bottom (v), 2 open all round, 3 that with corners. */
    private static final int TILES = 4;
    private static final TextureAtlasSprite[] NO_TILES = new TextureAtlasSprite[0];
    private static final Direction[] DIRECTIONS = Direction.values();
    /** Stand-in parts kept before the cache starts over (each is one model on the page). */
    private static final int MAX_CONNECTED = 4096;

    /** partInfo bits past the six glass faces. */
    private static final int UP_QUADS = 1 << 6;
    private static final int DOWN_QUADS = 1 << 7;
    /** Mask bits past the six faces' eight (build 31, panes): the same pane above, then its N/E/S/W arms; below likewise. */
    private static final long CAP_ABOVE_SAME = 1L << 48;
    private static final int CAP_ABOVE_SIDES = 49;
    private static final long CAP_ABOVE = 0x1FL << 48;
    private static final long CAP_BELOW_SAME = 1L << 53;
    private static final int CAP_BELOW_SIDES = 54;
    private static final long CAP_BELOW = 0x1FL << 53;

    private static final IdentityHashMap<TextureAtlasSprite, TextureAtlasSprite[]> tileSprites = new IdentityHashMap<>();
    private static final IdentityHashMap<BlockStateModelPart, Integer> partInfo = new IdentityHashMap<>();
    private static final IdentityHashMap<BlockStateModelPart, Long2ObjectOpenHashMap<BlockStateModelPart>> connected =
            new IdentityHashMap<>();
    private static int connectedCount;
    private static Object modelSet;
    private static final BlockPos.MutableBlockPos probe = new BlockPos.MutableBlockPos();

    private static final SpriteSource SOURCE = new SpriteSource() {
        @Override
        public void run(final ResourceManager resourceManager, final SpriteSource.Output output) {
            for (String texture : TEXTURES) {
                Identifier base = Identifier.withDefaultNamespace(texture);
                Optional<Resource> resource = resourceManager.getResource(SpriteSource.TEXTURE_ID_CONVERTER.idToFile(base));
                if (resource.isEmpty()) {
                    continue;
                }
                for (int t = 0; t < TILES; t++) {
                    int tile = t;
                    Resource file = resource.get();
                    output.add(tileId(base, tile), loader -> tile(base, file, tile));
                }
            }
        }

        @Override
        public MapCodec<? extends SpriteSource> codec() {
            return null; // never written out: it only exists while the atlas loads
        }
    };

    private BrowserConnectedTextures() {
    }

    private static String[] textures() {
        String[] all = new String[COLORS.length + 2];
        all[0] = "block/glass";
        all[1] = "block/tinted_glass";
        for (int i = 0; i < COLORS.length; i++) {
            all[i + 2] = "block/" + COLORS[i] + "_stained_glass";
        }
        return all;
    }

    private static Identifier tileId(final Identifier base, final int tile) {
        return Identifier.fromNamespaceAndPath("mcweb", base.getPath() + "_connected_" + tile);
    }

    // ---- atlas: the generated variants ----

    /** Pre-pass in SpriteSourceList.load, on the list it is about to wrap: the block atlas gets the variants. */
    public static List<SpriteSource> withSources(final List<SpriteSource> sources, final Identifier atlasId) {
        if ("minecraft".equals(atlasId.getNamespace()) && "blocks".equals(atlasId.getPath())) {
            sources.add(SOURCE);
        }
        return sources;
    }

    private static @Nullable SpriteContents tile(final Identifier base, final Resource resource, final int tile) {
        NativeImage original;
        try (InputStream in = resource.open()) {
            original = NativeImage.read(in);
        } catch (Exception unreadable) {
            return null;
        }
        try {
            int size = original.getWidth();
            if (size != original.getHeight() || size < 8) {
                return null; // animated strips and odd sizes keep the plain texture
            }
            NativeImage image = new NativeImage(size, size, false);
            image.copyFrom(original);
            int band = Math.max(2, size / 8); // the frame and the shading just inside it
            int mid = size / 2;
            if (tile != 1) {
                // Open left and right: the outer columns take the middle column, so the
                // top and bottom frame run straight through to the edge.
                for (int y = 0; y < size; y++) {
                    int fill = image.getPixel(mid, y);
                    for (int i = 0; i < band; i++) {
                        image.setPixel(i, y, fill);
                        image.setPixel(size - 1 - i, y, fill);
                    }
                }
            }
            if (tile != 0) {
                for (int x = 0; x < size; x++) {
                    int fill = image.getPixel(x, mid);
                    for (int i = 0; i < band; i++) {
                        image.setPixel(x, i, fill);
                        image.setPixel(x, size - 1 - i, fill);
                    }
                }
            }
            if (tile == 3) {
                // Inner corners: both edges open, the diagonal block is not glass.
                for (int y = 0; y < band; y++) {
                    for (int x = 0; x < band; x++) {
                        image.setPixel(x, y, original.getPixel(x, y));
                        image.setPixel(size - 1 - x, y, original.getPixel(size - 1 - x, y));
                        image.setPixel(x, size - 1 - y, original.getPixel(x, size - 1 - y));
                        image.setPixel(size - 1 - x, size - 1 - y, original.getPixel(size - 1 - x, size - 1 - y));
                    }
                }
            }
            return new SpriteContents(tileId(base, tile), new FrameSize(size, size), image);
        } catch (RuntimeException failure) {
            return null;
        } finally {
            original.close();
        }
    }

    // ---- meshing ----

    /** Glass blocks and panes (iron bars too: their texture is simply not one of the glass ones). */
    public static boolean handles(final BlockState state) {
        Block block = state.getBlock();
        return block instanceof TransparentBlock || block instanceof IronBarsBlock;
    }

    /** The resources changed (SectionCompiler.<init>, fast terrain): every cached part and sprite is stale. */
    public static void noteModelSet(final Object models) {
        if (models != modelSet) {
            modelSet = models;
            reset();
        }
    }

    private static void reset() {
        tileSprites.clear();
        partInfo.clear();
        connected.clear();
        connectedCount = 0;
    }

    /**
     * Pre-pass in ModelBlockRenderer.tesselateBlock right after collectParts, and
     * fast terrain's per-position parts: glass parts become their connected stand-ins.
     */
    public static void swapParts(final List<BlockStateModelPart> parts, final BlockAndTintGetter level, final BlockPos pos,
                                 final BlockState state) {
        if (!enabled || parts.isEmpty() || !handles(state)) {
            return;
        }
        try {
            int anyGlass = 0;
            for (int i = 0, n = parts.size(); i < n; i++) {
                anyGlass |= partInfo(parts.get(i)) & 63;
            }
            if (anyGlass == 0) {
                return; // iron bars
            }
            long mask = connections(level, pos, state);
            long caps = state.getBlock() instanceof IronBarsBlock ? caps(level, pos, state) : 0L;
            for (int i = 0, n = parts.size(); i < n; i++) {
                BlockStateModelPart part = parts.get(i);
                int info = partInfo(part);
                long partMask = 0L;
                for (int f = 0; f < 6; f++) {
                    if ((info & (1 << f)) != 0) {
                        partMask |= mask & (0xFFL << (f * 8));
                    }
                }
                if ((info & UP_QUADS) != 0) {
                    partMask |= caps & CAP_ABOVE;
                }
                if ((info & DOWN_QUADS) != 0) {
                    partMask |= caps & CAP_BELOW;
                }
                if (partMask != 0L) {
                    parts.set(i, connectedPart(part, partMask));
                }
            }
        } catch (RuntimeException failure) {
            // A bad model or texture never stops a chunk from building: it keeps the plain glass.
        }
    }

    /** Bits 0-5: faces with glass quads (Direction ordinal); UP_QUADS / DOWN_QUADS: any quad facing up / down. */
    private static int partInfo(final BlockStateModelPart part) {
        Integer known = partInfo.get(part);
        if (known != null) {
            return known;
        }
        int info = 0;
        for (int l = 0; l < 7; l++) {
            for (BakedQuad quad : part.getQuads(l < 6 ? DIRECTIONS[l] : null)) {
                if (tiles(quad.materialInfo().sprite()) != null) {
                    info |= 1 << quad.direction().ordinal();
                }
                info |= quad.direction() == Direction.UP ? UP_QUADS : quad.direction() == Direction.DOWN ? DOWN_QUADS : 0;
            }
        }
        partInfo.put(part, info);
        return info;
    }

    /**
     * Panes stacked on panes: CAP_ABOVE (and the pane above's four sides) when the
     * block above is the same pane, CAP_BELOW likewise. Their top and bottom edge
     * strips meet inside the wall there, and are left out where the other pane covers them.
     */
    private static long caps(final BlockAndTintGetter level, final BlockPos pos, final BlockState state) {
        long caps = 0L;
        BlockState above = level.getBlockState(probe.setWithOffset(pos, 0, 1, 0));
        if (above.getBlock() == state.getBlock()) {
            caps |= CAP_ABOVE_SAME | ((long) sides(above) << CAP_ABOVE_SIDES);
        }
        BlockState below = level.getBlockState(probe.setWithOffset(pos, 0, -1, 0));
        if (below.getBlock() == state.getBlock()) {
            caps |= CAP_BELOW_SAME | ((long) sides(below) << CAP_BELOW_SIDES);
        }
        return caps;
    }

    /** Bit 0 north, 1 east, 2 south, 3 west. */
    private static int sides(final BlockState pane) {
        return (pane.getValue(CrossCollisionBlock.NORTH) ? 1 : 0) | (pane.getValue(CrossCollisionBlock.EAST) ? 2 : 0)
                | (pane.getValue(CrossCollisionBlock.SOUTH) ? 4 : 0) | (pane.getValue(CrossCollisionBlock.WEST) ? 8 : 0);
    }

    /** A pane's top (bottom) edge quad that the same pane above (below) covers: left out. */
    private static boolean capped(final BakedQuad quad, final long mask) {
        if (quad.direction() == Direction.UP) {
            return (mask & CAP_ABOVE_SAME) != 0L && covered(quad, 1.0f, (int) (mask >>> CAP_ABOVE_SIDES) & 15);
        }
        if (quad.direction() == Direction.DOWN) {
            return (mask & CAP_BELOW_SAME) != 0L && covered(quad, 0.0f, (int) (mask >>> CAP_BELOW_SIDES) & 15);
        }
        return false;
    }

    /** True when a flat quad at height y lies inside the post or an arm the other pane has. */
    private static boolean covered(final BakedQuad quad, final float y, final int sides) {
        final float eps = 1.0e-4f;
        float x0 = 2.0f;
        float x1 = -2.0f;
        float z0 = 2.0f;
        float z1 = -2.0f;
        for (int v = 0; v < 4; v++) {
            Vector3fc p = quad.position(v);
            if (Math.abs(p.y() - y) > eps) {
                return false;
            }
            x0 = Math.min(x0, p.x());
            x1 = Math.max(x1, p.x());
            z0 = Math.min(z0, p.z());
            z1 = Math.max(z1, p.z());
        }
        final float post0 = 7.0f / 16.0f;
        final float post1 = 9.0f / 16.0f;
        boolean inX = x0 >= post0 - eps && x1 <= post1 + eps;
        boolean inZ = z0 >= post0 - eps && z1 <= post1 + eps;
        if (inX) {
            // North arm, post, south arm: one run along z.
            float from = (sides & 1) != 0 ? 0.0f : post0;
            float to = (sides & 4) != 0 ? 1.0f : post1;
            return z0 >= from - eps && z1 <= to + eps;
        }
        if (inZ) {
            float from = (sides & 8) != 0 ? 0.0f : post0;
            float to = (sides & 2) != 0 ? 1.0f : post1;
            return x0 >= from - eps && x1 <= to + eps;
        }
        return false;
    }

    private static TextureAtlasSprite @Nullable [] tiles(final TextureAtlasSprite base) {
        TextureAtlasSprite[] known = tileSprites.get(base);
        if (known == null) {
            known = NO_TILES;
            Identifier name = base.contents().name();
            if ("minecraft".equals(name.getNamespace()) && name.getPath().endsWith("glass")
                    && TextureAtlas.LOCATION_BLOCKS.equals(base.atlasLocation())) {
                AbstractTexture texture = Minecraft.getInstance().getTextureManager().getTexture(TextureAtlas.LOCATION_BLOCKS);
                if (texture instanceof TextureAtlas atlas) {
                    TextureAtlasSprite[] found = new TextureAtlasSprite[TILES];
                    boolean complete = true;
                    for (int t = 0; t < TILES && complete; t++) {
                        found[t] = atlas.getSprite(tileId(name, t));
                        complete = found[t] != atlas.missingSprite();
                    }
                    if (complete) {
                        known = found;
                    }
                }
            }
            tileSprites.put(base, known);
        }
        return known == NO_TILES ? null : known;
    }

    /**
     * Eight bits per face (Direction ordinal * 8): for the face's two in-plane
     * axes a (the first of x, y, z that is not the face's) and b, bit 0 a-, 1 a+,
     * 2 b-, 3 b+, then the diagonals 4 (a-,b-), 5 (a+,b-), 6 (a-,b+), 7 (a+,b+).
     * A diagonal is kept only when both of its edges connect.
     */
    private static long connections(final BlockAndTintGetter level, final BlockPos pos, final BlockState state) {
        Block block = state.getBlock();
        long mask = 0L;
        for (int f = 0; f < 6; f++) {
            Direction face = DIRECTIONS[f];
            if (same(level, block, pos, face.getStepX(), face.getStepY(), face.getStepZ())) {
                continue; // glass against glass: this face is culled
            }
            Direction.Axis axis = face.getAxis();
            Direction.Axis a = axis == Direction.Axis.X ? Direction.Axis.Y : Direction.Axis.X;
            Direction.Axis b = axis == Direction.Axis.Z ? Direction.Axis.Y : Direction.Axis.Z;
            int bits = 0;
            for (int i = 0; i < 8; i++) {
                int da = i < 4 ? (i == 0 ? -1 : i == 1 ? 1 : 0) : ((i & 1) == 0 ? -1 : 1);
                int db = i < 4 ? (i == 2 ? -1 : i == 3 ? 1 : 0) : (i < 6 ? -1 : 1);
                if (i >= 4) {
                    int edgeA = da < 0 ? 1 : 2;
                    int edgeB = db < 0 ? 4 : 8;
                    if ((bits & edgeA) == 0 || (bits & edgeB) == 0) {
                        continue;
                    }
                }
                int x = step(a, Direction.Axis.X, da) + step(b, Direction.Axis.X, db);
                int y = step(a, Direction.Axis.Y, da) + step(b, Direction.Axis.Y, db);
                int z = step(a, Direction.Axis.Z, da) + step(b, Direction.Axis.Z, db);
                if (same(level, block, pos, x, y, z)
                        && !same(level, block, pos, x + face.getStepX(), y + face.getStepY(), z + face.getStepZ())) {
                    bits |= 1 << i;
                }
            }
            mask |= (long) bits << (f * 8);
        }
        return mask;
    }

    private static int step(final Direction.Axis along, final Direction.Axis component, final int amount) {
        return along == component ? amount : 0;
    }

    private static boolean same(final BlockAndTintGetter level, final Block block, final BlockPos pos,
                                final int dx, final int dy, final int dz) {
        return level.getBlockState(probe.setWithOffset(pos, dx, dy, dz)).getBlock() == block;
    }

    private static BlockStateModelPart connectedPart(final BlockStateModelPart base, final long mask) {
        Long2ObjectOpenHashMap<BlockStateModelPart> byMask = connected.get(base);
        if (byMask == null) {
            byMask = new Long2ObjectOpenHashMap<>();
            connected.put(base, byMask);
        }
        BlockStateModelPart part = byMask.get(mask);
        if (part == null) {
            if (connectedCount >= MAX_CONNECTED) {
                connected.clear();
                connectedCount = 0;
                byMask = new Long2ObjectOpenHashMap<>();
                connected.put(base, byMask);
            }
            part = new Connected(base, mask);
            byMask.put(mask, part);
            connectedCount++;
        }
        return part;
    }

    /** A glass part with its glass quads cut and retextured for one connection mask. */
    private static final class Connected implements BlockStateModelPart {
        private final BlockStateModelPart base;
        private final List<BakedQuad>[] quads;

        @SuppressWarnings("unchecked")
        Connected(final BlockStateModelPart base, final long mask) {
            this.base = base;
            this.quads = new List[7];
            for (int l = 0; l < 7; l++) {
                List<BakedQuad> original = base.getQuads(l < 6 ? DIRECTIONS[l] : null);
                List<BakedQuad> out = null;
                for (int q = 0, n = original.size(); q < n; q++) {
                    BakedQuad quad = original.get(q);
                    if (capped(quad, mask)) {
                        if (out == null) {
                            out = new ArrayList<>(original.subList(0, q));
                        }
                        continue;
                    }
                    TextureAtlasSprite[] tiles = tiles(quad.materialInfo().sprite());
                    if (tiles == null) {
                        if (out != null) {
                            out.add(quad);
                        }
                        continue;
                    }
                    if (out == null) {
                        out = new ArrayList<>(original.subList(0, q));
                    }
                    cut(quad, tiles, (int) (mask >>> (quad.direction().ordinal() * 8)) & 0xFF, out);
                }
                this.quads[l] = out == null ? original : List.copyOf(out);
            }
        }

        @Override
        public List<BakedQuad> getQuads(final @Nullable Direction direction) {
            return this.quads[direction == null ? 6 : direction.ordinal()];
        }

        @Override
        public boolean useAmbientOcclusion() {
            return this.base.useAmbientOcclusion();
        }

        @Override
        public Material.Baked particleMaterial() {
            return this.base.particleMaterial();
        }

        @Override
        public int materialFlags() {
            return this.base.materialFlags();
        }
    }

    /**
     * Cuts a glass quad at the texture's middle lines and gives each piece the
     * variant its quarter needs; pieces that agree stay one quad.
     */
    private static void cut(final BakedQuad quad, final TextureAtlasSprite[] tiles, final int bits, final List<BakedQuad> out) {
        TextureAtlasSprite sprite = quad.materialInfo().sprite();
        float u0 = sprite.getU0();
        float du = sprite.getU1() - u0;
        float v0 = sprite.getV0();
        float dv = sprite.getV1() - v0;
        if (bits == 0 || du == 0.0f || dv == 0.0f) {
            out.add(quad);
            return;
        }
        float[] ru = new float[4];
        float[] rv = new float[4];
        for (int i = 0; i < 4; i++) {
            long uv = quad.packedUV(i);
            ru[i] = (UVPair.unpackU(uv) - u0) / du;
            rv[i] = (UVPair.unpackV(uv) - v0) / dv;
        }
        // Position as an affine function of (u, v), from vertices 0, 1, 2; vertex 3 must agree.
        float d1u = ru[1] - ru[0];
        float d1v = rv[1] - rv[0];
        float d2u = ru[2] - ru[0];
        float d2v = rv[2] - rv[0];
        float det = d1u * d2v - d2u * d1v;
        if (Math.abs(det) < 1.0e-6f) {
            out.add(quad);
            return;
        }
        Vector3fc p0 = quad.position(0);
        Vector3f e1 = new Vector3f(quad.position(1)).sub(p0);
        Vector3f e2 = new Vector3f(quad.position(2)).sub(p0);
        Vector3f bu = new Vector3f(e1).mul(d2v).sub(new Vector3f(e2).mul(d1v)).div(det);
        Vector3f bv = new Vector3f(e2).mul(d1u).sub(new Vector3f(e1).mul(d2u)).div(det);
        Vector3f origin = new Vector3f(p0).sub(new Vector3f(bu).mul(ru[0])).sub(new Vector3f(bv).mul(rv[0]));
        Vector3f check = new Vector3f(origin).add(new Vector3f(bu).mul(ru[3])).add(new Vector3f(bv).mul(rv[3]));
        if (check.distanceSquared(quad.position(3)) > 1.0e-6f) {
            out.add(quad);
            return;
        }
        // Which in-plane neighbour each texture direction points at (see connections()).
        Direction.Axis faceAxis = quad.direction().getAxis();
        Direction.Axis a = faceAxis == Direction.Axis.X ? Direction.Axis.Y : Direction.Axis.X;
        int uAxis = dominant(bu);
        int vAxis = dominant(bv);
        if (uAxis < 0 || vAxis < 0 || uAxis == vAxis || uAxis == faceAxis.ordinal() || vAxis == faceAxis.ordinal()) {
            out.add(quad);
            return;
        }
        boolean uIsA = uAxis == a.ordinal();
        boolean uPositive = component(bu, uAxis) > 0.0f;
        boolean vPositive = component(bv, vAxis) > 0.0f;

        float umin = Math.min(Math.min(ru[0], ru[1]), Math.min(ru[2], ru[3]));
        float umax = Math.max(Math.max(ru[0], ru[1]), Math.max(ru[2], ru[3]));
        float vmin = Math.min(Math.min(rv[0], rv[1]), Math.min(rv[2], rv[3]));
        float vmax = Math.max(Math.max(rv[0], rv[1]), Math.max(rv[2], rv[3]));
        float[] us = umin < 0.5f && umax > 0.5f ? new float[]{umin, 0.5f, umax} : new float[]{umin, umax};
        float[] vs = vmin < 0.5f && vmax > 0.5f ? new float[]{vmin, 0.5f, vmax} : new float[]{vmin, vmax};
        int pieces = (us.length - 1) * (vs.length - 1);
        int[] tile = new int[pieces];
        boolean uniform = true;
        for (int j = 0, k = 0; j < vs.length - 1; j++) {
            for (int i = 0; i < us.length - 1; i++, k++) {
                boolean uHigh = us[i] + us[i + 1] > 1.0f;
                boolean vHigh = vs[j] + vs[j + 1] > 1.0f;
                // Texture u grows along bu: the high half's edge neighbour is the +bu side.
                boolean uSidePositive = uHigh == uPositive;
                boolean vSidePositive = vHigh == vPositive;
                boolean aPositive = uIsA ? uSidePositive : vSidePositive;
                boolean bPositive = uIsA ? vSidePositive : uSidePositive;
                boolean aEdge = (bits & (aPositive ? 2 : 1)) != 0;
                boolean bEdge = (bits & (bPositive ? 8 : 4)) != 0;
                boolean diagonal = (bits & (1 << (4 + (aPositive ? 1 : 0) + (bPositive ? 2 : 0)))) != 0;
                boolean uEdge = uIsA ? aEdge : bEdge;
                boolean vEdge = uIsA ? bEdge : aEdge;
                tile[k] = uEdge ? (vEdge ? (diagonal ? 2 : 3) : 0) : (vEdge ? 1 : -1);
                uniform &= tile[k] == tile[0];
            }
        }
        if (uniform) {
            out.add(tile[0] < 0 ? quad : piece(quad, ru, rv, umin, umax, vmin, vmax, umin, umax, vmin, vmax,
                    origin, bu, bv, tiles[tile[0]]));
            return;
        }
        for (int j = 0, k = 0; j < vs.length - 1; j++) {
            for (int i = 0; i < us.length - 1; i++, k++) {
                out.add(piece(quad, ru, rv, umin, umax, vmin, vmax, us[i], us[i + 1], vs[j], vs[j + 1],
                        origin, bu, bv, tile[k] < 0 ? sprite : tiles[tile[k]]));
            }
        }
    }

    /** The part of the quad over [ua, ub] x [va, vb] of its texture, each vertex at the same corner as in the quad. */
    private static BakedQuad piece(final BakedQuad quad, final float[] ru, final float[] rv,
                                   final float umin, final float umax, final float vmin, final float vmax,
                                   final float ua, final float ub, final float va, final float vb,
                                   final Vector3f origin, final Vector3f bu, final Vector3f bv, final TextureAtlasSprite to) {
        Vector3fc[] p = new Vector3fc[4];
        long[] uv = new long[4];
        for (int i = 0; i < 4; i++) {
            float u = Math.abs(ru[i] - umin) <= Math.abs(ru[i] - umax) ? ua : ub;
            float v = Math.abs(rv[i] - vmin) <= Math.abs(rv[i] - vmax) ? va : vb;
            p[i] = new Vector3f(origin).add(new Vector3f(bu).mul(u)).add(new Vector3f(bv).mul(v));
            uv[i] = UVPair.pack(to.getU(u), to.getV(v));
        }
        BakedQuad.MaterialInfo m = quad.materialInfo();
        BakedQuad.MaterialInfo material = to == m.sprite() ? m
                : new BakedQuad.MaterialInfo(to, m.layer(), m.itemRenderType(), m.tintIndex(), m.shade(), m.lightEmission());
        return new BakedQuad(p[0], p[1], p[2], p[3], uv[0], uv[1], uv[2], uv[3], quad.direction(), material);
    }

    /** The axis (Direction.Axis ordinal) a vector mostly runs along, or -1 when it has no clear one. */
    private static int dominant(final Vector3f vector) {
        float x = Math.abs(vector.x);
        float y = Math.abs(vector.y);
        float z = Math.abs(vector.z);
        float max = Math.max(x, Math.max(y, z));
        if (max < 1.0e-6f) {
            return -1;
        }
        return max == x ? 0 : max == y ? 1 : 2;
    }

    private static float component(final Vector3f vector, final int axis) {
        return axis == 0 ? vector.x : axis == 1 ? vector.y : vector.z;
    }
}
