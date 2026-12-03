package com.mojang.blaze3d.vertex;

import com.mojang.blaze3d.PrimitiveTopology;
import java.nio.ByteOrder;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.util.ARGB;
import net.minecraft.util.Mth;
import org.joml.Matrix4f;
import org.joml.Vector3f;
import org.lwjgl.system.BrowserNativeMemory;

/**
 * Build 29: BufferBuilder's entity and block vertex fast paths, written straight
 * into the browser heap block.
 *
 * <p>Vanilla writes each vertex with 8 to 11 {@code MemoryUtil.memPut*} calls, and
 * in the browser every one of them looks up the heap block that owns the address
 * ({@link BrowserNativeMemory}). Here one vertex, or every vertex of a model cube
 * (mobs, players, armor, chests), costs one lookup. The bytes are the same as
 * vanilla's: same offsets, ABGR colour, packed light and overlay, clamped normal
 * bytes, padding byte left alone. The bookkeeping matches n {@code beginVertex()}
 * calls: vertex count, last vertex pointer, and the same buffer reservation.</p>
 *
 * <p>Hooks (build.gradle, "build 29"): {@code BufferBuilder.addVertex(11 args)} and
 * {@code ModelPart.Cube.compile} return early when these return true. Anything
 * unusual (not building, a half-written vertex, LINES, the vertex cap, another
 * vertex format or consumer) returns false and runs vanilla's code.</p>
 */
public final class BrowserVertexWriter {
    private static final boolean LITTLE_ENDIAN = ByteOrder.nativeOrder() == ByteOrder.LITTLE_ENDIAN;
    private static final int MAX_VERTICES = 16777215;

    private BrowserVertexWriter() {
    }

    /** Address of {@code n} new vertices, or -1 when vanilla's beginVertex() must run instead. */
    private static long reserve(final BufferBuilder b, final int n) {
        if (!LITTLE_ENDIAN || !b.building || b.elementsToFill != 0 || b.primitiveTopology == PrimitiveTopology.LINES
                || b.vertices + n > MAX_VERTICES) {
            return -1L;
        }
        long pointer = b.buffer.reserve(n * b.vertexSize);
        b.vertices += n;
        b.vertexPointer = pointer + (long) (n - 1) * b.vertexSize;
        return pointer;
    }

    public static boolean addVertex(final BufferBuilder b, final float x, final float y, final float z, final int color,
                                    final float u, final float v, final int overlayCoords, final int lightCoords,
                                    final float nx, final float ny, final float nz) {
        if (b.entityFormat) {
            long pointer = reserve(b, 1);
            if (pointer == -1L) {
                return false;
            }
            entityVertex(BrowserNativeMemory.storageAt(pointer), BrowserNativeMemory.offsetAt(pointer),
                    x, y, z, ARGB.toABGR(color), u, v, overlayCoords, lightCoords,
                    normalByte(nx), normalByte(ny), normalByte(nz));
            return true;
        }
        if (b.blockFormat) {
            long pointer = reserve(b, 1);
            if (pointer == -1L) {
                return false;
            }
            byte[] d = BrowserNativeMemory.storageAt(pointer);
            int o = BrowserNativeMemory.offsetAt(pointer);
            putFloat(d, o, x);
            putFloat(d, o + 4, y);
            putFloat(d, o + 8, z);
            putInt(d, o + 12, ARGB.toABGR(color));
            putFloat(d, o + 16, u);
            putFloat(d, o + 20, v);
            putInt(d, o + 24, lightCoords);
            return true;
        }
        return false;
    }

    /** ModelPart.Cube.compile for a plain entity-format BufferBuilder: all of the cube's vertices at once. */
    public static boolean compileCube(final ModelPart.Cube cube, final PoseStack.Pose pose, final VertexConsumer builder,
                                      final int lightCoords, final int overlayCoords, final int color) {
        if (builder == null || builder.getClass() != BufferBuilder.class) {
            return false;
        }
        BufferBuilder b = (BufferBuilder) builder;
        if (!b.entityFormat) {
            return false;
        }
        ModelPart.Polygon[] polygons = cube.polygons;
        int count = 0;
        for (ModelPart.Polygon polygon : polygons) {
            count += polygon.vertices().length;
        }
        if (count == 0) {
            return true;
        }
        long pointer = reserve(b, count);
        if (pointer == -1L) {
            return false;
        }
        byte[] d = BrowserNativeMemory.storageAt(pointer);
        int o = BrowserNativeMemory.offsetAt(pointer);
        int stride = b.vertexSize;
        int abgr = ARGB.toABGR(color);
        Matrix4f matrix = pose.pose();
        Vector3f scratchVector = new Vector3f();
        for (ModelPart.Polygon polygon : polygons) {
            Vector3f normal = pose.transformNormal(polygon.normal(), scratchVector);
            byte nx = normalByte(normal.x());
            byte ny = normalByte(normal.y());
            byte nz = normalByte(normal.z());
            for (ModelPart.Vertex vertex : polygon.vertices()) {
                Vector3f pos = matrix.transformPosition(vertex.worldX(), vertex.worldY(), vertex.worldZ(), scratchVector);
                entityVertex(d, o, pos.x(), pos.y(), pos.z(), abgr, vertex.u(), vertex.v(), overlayCoords, lightCoords,
                        nx, ny, nz);
                o += stride;
            }
        }
        return true;
    }

    /** DefaultVertexFormat.ENTITY: position, colour, uv, overlay, light, normal (byte 35 is padding). */
    private static void entityVertex(final byte[] d, final int o, final float x, final float y, final float z, final int abgr,
                                     final float u, final float v, final int overlay, final int light,
                                     final byte nx, final byte ny, final byte nz) {
        putFloat(d, o, x);
        putFloat(d, o + 4, y);
        putFloat(d, o + 8, z);
        putInt(d, o + 12, abgr);
        putFloat(d, o + 16, u);
        putFloat(d, o + 20, v);
        putInt(d, o + 24, overlay);
        putInt(d, o + 28, light);
        d[o + 32] = nx;
        d[o + 33] = ny;
        d[o + 34] = nz;
    }

    /** BufferBuilder.normalIntValue. */
    private static byte normalByte(final float c) {
        return (byte) ((int) (Mth.clamp(c, -1.0F, 1.0F) * 127.0F) & 0xFF);
    }

    private static void putFloat(final byte[] d, final int o, final float value) {
        putInt(d, o, Float.floatToRawIntBits(value));
    }

    private static void putInt(final byte[] d, final int o, final int value) {
        d[o] = (byte) value;
        d[o + 1] = (byte) (value >>> 8);
        d[o + 2] = (byte) (value >>> 16);
        d[o + 3] = (byte) (value >>> 24);
    }
}
