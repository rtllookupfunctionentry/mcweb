package org.lwjgl.opengl;

import dev.mcweb.graal.webgl.WebGl;

/**
 * The extension flags vanilla reads, as WebGL2 provides them. Every one is
 * false except anisotropic filtering, so vanilla takes its plain OpenGL 3.3
 * paths (emulated DSA, separate vertex arrays, no indirect draws).
 */
public final class GLCapabilities {
    public final boolean GL_ARB_base_instance = false;
    public final boolean GL_ARB_buffer_storage = false;
    public final boolean GL_ARB_clip_control = false;
    public final boolean GL_ARB_debug_output = false;
    public final boolean GL_ARB_direct_state_access = false;
    public final boolean GL_ARB_draw_indirect = false;
    public final boolean GL_ARB_multi_draw_indirect = false;
    public final boolean GL_ARB_shader_draw_parameters = false;
    public final boolean GL_ARB_vertex_attrib_binding = false;
    public final boolean GL_EXT_debug_label = false;
    public final boolean GL_EXT_texture_filter_anisotropic;
    public final boolean GL_KHR_debug = false;

    GLCapabilities() {
        GL_EXT_texture_filter_anisotropic = WebGl.hasAnisotropy();
    }
}
