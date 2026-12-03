package net.minecraft.client.renderer;

import com.mojang.blaze3d.buffers.Std140Builder;
import com.mojang.blaze3d.buffers.Std140SizeCalculator;
import it.unimi.dsi.fastutil.objects.Reference2IntOpenHashMap;
import java.nio.ByteBuffer;
import net.minecraft.client.BrowserMods;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.util.LightCoordsUtil;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.EntityTypes;
import net.minecraft.world.entity.LivingEntity;
import net.minecraft.world.entity.item.ItemEntity;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.BlockAndLightGetter;
import net.minecraft.world.level.block.BaseTorchBlock;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.CampfireBlock;
import net.minecraft.world.level.block.RedstoneTorchBlock;
import net.minecraft.world.phys.Vec3;
import org.graalvm.webimage.api.JS;

/**
 * Dynamic lights (MC-Web mods; OptiFine / LambDynamicLights behaviour, own code):
 * a held torch, a dropped glowstone block, a burning zombie or a blaze lights
 * the area around it without placing anything.
 *
 * <p>Nothing is relit on the CPU and no chunk is rebuilt. Up to eight light
 * sources are written into the Globals uniform block every frame (it already
 * goes to every terrain draw), and the terrain vertex shader raises each
 * vertex's block light to {@code level - distance} from the nearest source.
 * Entities and block entities (chests, signs...) take the same value on the
 * CPU through their packed light coords. A frame with no source costs one
 * compare per terrain vertex.</p>
 *
 * <p>Hooks (build.gradle, "mods" pre-pass): {@code GlobalSettingsUniform.UBO_SIZE}
 * goes through {@link #extendSize} (nine more vec4s: 56 → 208 bytes) and
 * {@code update}'s final {@code Std140Builder.get()} through
 * {@link #writeGlobals}; {@code EntityRenderer.getPackedLightCoords} returns
 * through {@link #entityLight}; {@code BlockEntityRenderState} reads light
 * through {@link #blockLight}. The terrain shaders are rewritten on the page
 * by {@link #installHostPatch} (WebGL2 shaderSource and WebGPU
 * createShaderModule), so the site's renderers need no change.</p>
 */
public final class BrowserDynamicLights {
    private static final int MAX_LIGHTS = 8;
    /** Sources further than this from the camera are ignored (their light could not reach anything drawn near the player). */
    private static final double RANGE = 64.0;
    private static final int WATER_SENSITIVE = 0x100;

    private static final Reference2IntOpenHashMap<Item> ITEM_LIGHT = new Reference2IntOpenHashMap<>();

    static {
        ITEM_LIGHT.defaultReturnValue(-1);
    }

    // Candidates: the player every client tick, other entities every second
    // tick (build 27; collect() skips removed ones in between).
    private static long ticks;
    private static Entity[] candidates = new Entity[32];
    private static int[] candidateLevels = new int[32];
    private static int candidateCount;

    // This frame's lights, nearest first (world coordinates).
    private static final double[] lightX = new double[MAX_LIGHTS];
    private static final double[] lightY = new double[MAX_LIGHTS];
    private static final double[] lightZ = new double[MAX_LIGHTS];
    private static final float[] lightLevel = new float[MAX_LIGHTS];
    private static final double[] lightDist = new double[MAX_LIGHTS];
    private static int lightCount;

    private BrowserDynamicLights() {
    }

    /** GlobalSettingsUniform.&lt;clinit&gt;: room for McwebDynInfo and McwebDynLights[8]. */
    public static int extendSize(final Std140SizeCalculator calculator) {
        calculator.putVec4();
        for (int i = 0; i < MAX_LIGHTS; i++) {
            calculator.putVec4();
        }
        return calculator.get();
    }

    /** GlobalSettingsUniform.update, once per frame: pick this frame's lights and append them. */
    public static ByteBuffer writeGlobals(final Std140Builder builder, final DeltaTracker deltaTracker, final Vec3 cameraPos) {
        collect(deltaTracker.getGameTimeDeltaPartialTick(false), cameraPos);
        builder.putVec4(lightCount, 0.0F, 0.0F, 0.0F);
        for (int i = 0; i < MAX_LIGHTS; i++) {
            if (i < lightCount) {
                // Camera-relative, like the shader's vertex position.
                builder.putVec4((float) (lightX[i] - cameraPos.x), (float) (lightY[i] - cameraPos.y),
                        (float) (lightZ[i] - cameraPos.z), lightLevel[i]);
            } else {
                builder.putVec4(0.0F, 0.0F, 0.0F, 0.0F);
            }
        }
        return builder.get();
    }

    /** Client tick: which entities give light now (held and dropped items, fire, glowing mobs). */
    public static void tick(final Minecraft minecraft) {
        ClientLevel level = minecraft.level;
        Entity self = minecraft.getCameraEntity();
        if (!BrowserMods.DYNLIGHTS.get() || level == null || self == null) {
            candidateCount = 0;
            return;
        }
        if (!BrowserMods.DYNLIGHTS_ENTITIES.get()) {
            candidateCount = 0;
            addCandidate(self);
            if (minecraft.player != null && minecraft.player != self) {
                addCandidate(minecraft.player);
            }
            return;
        }
        if ((++ticks & 1) != 0) {
            return;
        }
        candidateCount = 0;
        double rangeSqr = RANGE * RANGE;
        for (Entity entity : level.entitiesForRendering()) {
            if (entity.distanceToSqr(self) <= rangeSqr) {
                addCandidate(entity);
            }
        }
    }

    private static void addCandidate(final Entity entity) {
        if (entity.isRemoved() || entity.isSpectator()) {
            return;
        }
        int level = sourceLevel(entity);
        if (level <= 0) {
            return;
        }
        if (candidateCount == candidates.length) {
            candidates = java.util.Arrays.copyOf(candidates, candidateCount * 2);
            candidateLevels = java.util.Arrays.copyOf(candidateLevels, candidateCount * 2);
        }
        candidates[candidateCount] = entity;
        candidateLevels[candidateCount++] = level;
    }

    private static int sourceLevel(final Entity entity) {
        int level = entity.displayFireAnimation() ? 15 : 0;
        EntityType<?> type = entity.getType();
        if (type == EntityTypes.BLAZE) {
            level = Math.max(level, 10);
        } else if (type == EntityTypes.MAGMA_CUBE) {
            level = Math.max(level, 8);
        } else if (type == EntityTypes.FIREBALL || type == EntityTypes.SMALL_FIREBALL || type == EntityTypes.DRAGON_FIREBALL) {
            level = Math.max(level, 14);
        } else if (type == EntityTypes.TNT) {
            level = Math.max(level, 10);
        } else if (type == EntityTypes.SPECTRAL_ARROW) {
            level = Math.max(level, 8);
        }
        boolean wet = BrowserMods.DYNLIGHTS_WATER.get() && entity.isUnderWater();
        if (entity instanceof ItemEntity item) {
            level = Math.max(level, itemLevel(item.getItem(), wet));
        } else if (entity instanceof LivingEntity living) {
            level = Math.max(level, Math.max(itemLevel(living.getMainHandItem(), wet), itemLevel(living.getOffhandItem(), wet)));
        }
        return level;
    }

    private static int itemLevel(final ItemStack stack, final boolean wet) {
        if (stack.isEmpty()) {
            return 0;
        }
        Item item = stack.getItem();
        int value = ITEM_LIGHT.getInt(item);
        if (value < 0) {
            value = computeItemLight(item);
            ITEM_LIGHT.put(item, value);
        }
        return wet && (value & WATER_SENSITIVE) != 0 ? 0 : value & 0xFF;
    }

    private static int computeItemLight(final Item item) {
        if (item instanceof BlockItem blockItem) {
            Block block = blockItem.getBlock();
            int emission = block.defaultBlockState().getLightEmission();
            boolean flame = block instanceof BaseTorchBlock && !(block instanceof RedstoneTorchBlock) || block instanceof CampfireBlock;
            return emission | (flame && emission > 0 ? WATER_SENSITIVE : 0);
        }
        if (item == Items.LAVA_BUCKET || item == Items.NETHER_STAR) {
            return 15;
        }
        if (item == Items.FIRE_CHARGE) {
            return 14 | WATER_SENSITIVE;
        }
        if (item == Items.BLAZE_ROD) {
            return 10;
        }
        if (item == Items.GLOW_INK_SAC || item == Items.END_CRYSTAL) {
            return 10;
        }
        if (item == Items.GLOWSTONE_DUST || item == Items.BLAZE_POWDER || item == Items.GLOW_BERRIES
                || item == Items.MAGMA_CREAM || item == Items.SPECTRAL_ARROW || item == Items.EXPERIENCE_BOTTLE) {
            return 8;
        }
        return 0;
    }

    /** Nearest MAX_LIGHTS candidates, at their interpolated positions. */
    private static void collect(final float partialTick, final Vec3 camera) {
        lightCount = 0;
        if (!BrowserMods.DYNLIGHTS.get()) {
            return;
        }
        ClientLevel level = Minecraft.getInstance().level;
        for (int i = 0; i < candidateCount; i++) {
            Entity entity = candidates[i];
            if (entity.isRemoved() || entity.level() != level) {
                continue;
            }
            Vec3 pos = entity.getPosition(partialTick);
            double x = pos.x;
            double y = pos.y + (entity instanceof LivingEntity ? entity.getEyeHeight() * 0.85 : entity.getBbHeight() * 0.5);
            double z = pos.z;
            double dx = x - camera.x;
            double dy = y - camera.y;
            double dz = z - camera.z;
            double dist = dx * dx + dy * dy + dz * dz;
            if (dist > RANGE * RANGE) {
                continue;
            }
            int slot = lightCount;
            while (slot > 0 && lightDist[slot - 1] > dist) {
                slot--;
            }
            if (slot >= MAX_LIGHTS) {
                continue;
            }
            int last = Math.min(lightCount, MAX_LIGHTS - 1);
            for (int j = last; j > slot; j--) {
                lightX[j] = lightX[j - 1];
                lightY[j] = lightY[j - 1];
                lightZ[j] = lightZ[j - 1];
                lightLevel[j] = lightLevel[j - 1];
                lightDist[j] = lightDist[j - 1];
            }
            lightX[slot] = x;
            lightY[slot] = y;
            lightZ[slot] = z;
            lightLevel[slot] = candidateLevels[i];
            lightDist[slot] = dist;
            if (lightCount < MAX_LIGHTS) {
                lightCount++;
            }
        }
    }

    /** The brightest dynamic light at a world position, in packed-light units (0..240). */
    private static int dynamicAt(final double x, final double y, final double z) {
        float best = 0.0F;
        for (int i = 0; i < lightCount; i++) {
            double dx = x - lightX[i];
            double dy = y - lightY[i];
            double dz = z - lightZ[i];
            float value = lightLevel[i] - (float) Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (value > best) {
                best = value;
            }
        }
        return (int) (Math.min(best, 15.0F) * 16.0F);
    }

    private static int raise(final int packed, final int dynamic) {
        return dynamic > (packed & 0xFFFF) ? (packed & 0xFFFF0000) | dynamic : packed;
    }

    /** EntityRenderer.getPackedLightCoords, on return. */
    public static int entityLight(final int packed, final Entity entity, final float partialTick) {
        if (lightCount == 0) {
            return packed;
        }
        Vec3 probe = entity.getLightProbePosition(partialTick);
        return raise(packed, dynamicAt(probe.x, probe.y, probe.z));
    }

    /** BlockEntityRenderState's light lookup. */
    public static int blockLight(final BlockAndLightGetter level, final BlockPos pos) {
        int packed = LightCoordsUtil.getLightCoords(level, pos);
        if (lightCount == 0) {
            return packed;
        }
        return raise(packed, dynamicAt(pos.getX() + 0.5, pos.getY() + 0.5, pos.getZ() + 0.5));
    }

    /**
     * Rewrites the shaders as the page compiles them: the terrain vertex
     * shaders (vanilla terrain, the fast terrain and fast water programs) raise
     * block light by distance in their lightmap lookup. In GLSL every Globals
     * block gets the light array, since a block must read the same in both
     * stages of a program (the terrain fragment shaders declare it too). In
     * WGSL only the terrain module changes; WebGPU only needs the bound range
     * to be large enough, and the buffer is. A shader whose text does not
     * match is left untouched, so a renderer change upstream only loses the
     * effect, never the shader.
     */
    @JS.Coerce
    @JS(value = "if (globalThis.__mcwebDynLightsPatch) return;"
            + "globalThis.__mcwebDynLightsPatch = true;"
            + "const blockRe = /(uniform\\s+Globals\\s*\\{[^}]*?int\\s+UseRgss\\s*;)(\\s*\\})/;"
            + "const lightRe = /sample_lightmap\\(\\s*Sampler2\\s*,\\s*(UV2|uv2)\\s*\\)/g;"
            + "const glslFn = '\\nivec2 mcweb_dyn_uv(ivec2 uv, vec3 p) {\\n'"
            + " + '    int n = int(McwebDynInfo.x);\\n'"
            + " + '    if (n == 0) return uv;\\n'"
            + " + '    float best = 0.0;\\n'"
            + " + '    for (int i = 0; i < 8; i++) {\\n'"
            + " + '        if (i >= n) break;\\n'"
            + " + '        vec4 l = McwebDynLights[i];\\n'"
            + " + '        best = max(best, l.w - distance(p, l.xyz));\\n'"
            + " + '    }\\n'"
            + " + '    return ivec2(max(uv.x, int(clamp(best, 0.0, 15.0) * 16.0)), uv.y);\\n'"
            + " + '}\\n';"
            + "const patchGlsl = (src) => {"
            + "  if (typeof src !== 'string' || !blockRe.test(src)) return src;"
            + "  let out = src;"
            + "  const main = src.indexOf('void main(');"
            + "  lightRe.lastIndex = 0;"
            + "  if (main >= 0 && src.indexOf('ChunkPosition - CameraBlockPos') >= 0 && lightRe.test(src)) {"
            + "    lightRe.lastIndex = 0;"
            + "    out = src.slice(0, main) + glslFn + src.slice(main).replace(lightRe, 'sample_lightmap(Sampler2, mcweb_dyn_uv($1, pos))');"
            + "    globalThis.__mcwebDynLightsPatched = (globalThis.__mcwebDynLightsPatched || 0) + 1;"
            + "  }"
            + "  return out.replace(blockRe, '$1\\n    vec4 McwebDynInfo;\\n    vec4 McwebDynLights[8];$2');"
            + "};"
            + "if (typeof WebGL2RenderingContext !== 'undefined') {"
            + "  const shaderSource = WebGL2RenderingContext.prototype.shaderSource;"
            + "  WebGL2RenderingContext.prototype.shaderSource = function (shader, src) {"
            + "    return shaderSource.call(this, shader, patchGlsl(src));"
            + "  };"
            + "}"
            + "const structRe = /(UseRgss:\\s*i32,)(\\s*\\})/;"
            + "const wgslLightRe = /output\\.lightCoord = clamp\\(\\s*vec2<f32>\\(([^;]*?)\\) \\/ 256\\.0/;"
            + "const wgslFn = '\\nfn mcweb_dyn_uv(uv: vec2<f32>, p: vec3<f32>) -> vec2<f32> {\\n'"
            + " + '  let n = i32(Globals.McwebDynInfo.x);\\n'"
            + " + '  if (n == 0) { return uv; }\\n'"
            + " + '  var best = 0.0;\\n'"
            + " + '  for (var i = 0; i < 8; i = i + 1) {\\n'"
            + " + '    if (i >= n) { break; }\\n'"
            + " + '    let l = Globals.McwebDynLights[i];\\n'"
            + " + '    best = max(best, l.w - distance(p, l.xyz));\\n'"
            + " + '  }\\n'"
            + " + '  return vec2<f32>(max(uv.x, clamp(best, 0.0, 15.0) * 16.0), uv.y);\\n'"
            + " + '}\\n';"
            + "const patchWgsl = (code) => {"
            + "  if (typeof code !== 'string' || code.indexOf('ChunkPosition - vec3<i32>(Globals.CameraBlockPosX') < 0"
            + "      || code.indexOf('var<uniform> Globals: Globals_t') < 0 || !structRe.test(code) || !wgslLightRe.test(code)) return code;"
            + "  globalThis.__mcwebDynLightsPatched = (globalThis.__mcwebDynLightsPatched || 0) + 1;"
            + "  return code.replace(structRe, '$1\\n  McwebPad0: i32,\\n  McwebPad1: i32,\\n  McwebDynInfo: vec4<f32>,\\n  McwebDynLights: array<vec4<f32>, 8>,$2')"
            + "    .replace(wgslLightRe, 'output.lightCoord = clamp(\\n    mcweb_dyn_uv(vec2<f32>($1), worldPos) / 256.0') + wgslFn;"
            + "};"
            + "if (typeof GPUDevice !== 'undefined') {"
            + "  const createShaderModule = GPUDevice.prototype.createShaderModule;"
            + "  GPUDevice.prototype.createShaderModule = function (desc) {"
            + "    if (desc && typeof desc.code === 'string') {"
            + "      const code = patchWgsl(desc.code);"
            + "      if (code !== desc.code) desc = Object.assign({}, desc, {code});"
            + "    }"
            + "    return createShaderModule.call(this, desc);"
            + "  };"
            + "}",
            args = {})
    public static native void installHostPatch();
}
