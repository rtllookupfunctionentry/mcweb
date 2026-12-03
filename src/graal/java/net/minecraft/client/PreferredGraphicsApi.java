package net.minecraft.client;

import com.mojang.blaze3d.systems.GpuBackend;
import com.mojang.serialization.Codec;
import com.mojang.blaze3d.opengl.GlBackend;
import dev.mcweb.graal.webgl.WebGl;
import dev.mcweb.graal.webgpu.WebGpuBackend;
import net.minecraft.network.chat.Component;
import net.minecraft.util.StringRepresentable;

/** Browser-profile replacement for the JAR's backend ordering method. */
public enum PreferredGraphicsApi implements StringRepresentable {
    DEFAULT("default", "options.graphicsApi.default"),
    OPENGL("opengl", "options.graphicsApi.opengl"),
    VULKAN("vulkan", "options.graphicsApi.vulkan");

    public static final Codec<PreferredGraphicsApi> CODEC =
            StringRepresentable.fromEnum(PreferredGraphicsApi::values);

    private final String serializedName;
    private final Component key;

    PreferredGraphicsApi(String serializedName, String translationKey) {
        this.serializedName = serializedName;
        this.key = Component.translatable(translationKey);
    }

    public Component caption() {
        return key;
    }

    @Override
    public String getSerializedName() {
        return serializedName;
    }

    /**
     * The page picks the renderer before Java starts: WebGPU when the browser
     * offers an adapter, otherwise WebGL2, which runs vanilla's own OpenGL
     * backend over web/dev/webgl2-host.js.
     */
    public GpuBackend[] getBackendsToTry() {
        if (WebGl.isActive()) {
            return new GpuBackend[] {new GlBackend()};
        }
        return new GpuBackend[] {new WebGpuBackend()};
    }
}
