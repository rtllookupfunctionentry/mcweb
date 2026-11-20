// MC-Web: PEAK's chunk grass (GrassRenderer) without compute shaders.
//
// On Windows, GrassRenderer.Render() dispatches the GenerateGeometry kernel of
// GrassGeometryCompute (one thread per GrassPoint, appending one 148-byte
// blade each into an append buffer of 10000) and draws the blades with
// DrawProceduralIndirect and Peak/Grass. WebGL 2 has no compute shaders, so
// this is that kernel translated to C# (from its D3D11 program), writing an
// ordinary Mesh that Peak/Grass (tools/peak/shaders/Peak_Grass.shader) draws.
//
// NOTE: nothing in PEAK calls GrassRenderer.Render() (it is private, nothing
// calls it by name, and grassGeometryKernel is never created), so the Windows
// game never draws this grass. To keep the web build looking the same, the CPU
// grass is off unless Enabled is set.
//
// What the kernel does per point (p = worldPos, n = normal, as stored):
//   a = normalize(cross(n, up)) (normalized over xz only), b = normalize(cross(n, a));
//   a hash of p.xz picks a yaw h (0..1) about normalize(n);
//   size = 0.5 + 0.5 * scale; the blade is a size x size quad standing on p along n,
//   its width along b turned by the yaw: corners p -/+ w * size/2 at the root and
//   the same + n * size at the top; uv (1,0.01) (0.01,0.01) (0.01,1) / (1,1);
//   the 6 corners are two triangles (0 1 2) (2 3 0), the blade normal is n as stored.
//   Camera: if the blade's face points away from _CameraWSPos it is turned another
//   180 degrees, so it always shows its front: same positions, uv.x mirrored, other
//   winding. A mesh can't do that per frame without a rebuild, so the mesh keeps
//   the unturned blades and Peak/Grass draws both faces, mirroring uv.x on the back
//   face (for a flat quad the two tests are the same).
//   No _Time (wind and player push are in the vertex shader), no distance or LOD
//   culling in the kernel; GrassRenderer only draws chunks next to the camera's.
//
// Cost: a chunk's mesh is built once (when the camera comes within 2 chunks of it,
// at most one such prefetch a frame; at once if it has to draw) and released when
// the camera is more than 3 chunks away. Per frame it is a chunk-distance test per
// GrassRenderer and one RenderMesh for each of the (at most 27) chunks drawn.
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Unity.Mathematics;
using UnityEngine;
using UnityEngine.Rendering;

public static class MCWebGrass
{
	// Off: the Windows game doesn't draw this grass (see above).
	public static bool Enabled = false;

	// GrassRenderer.MAX_GRASS: the append buffer's size.
	const int MAX_GRASS = 10000;

	// Chunks (in GrassChunking.CHUNK_SIZE steps) around the camera's: drawn
	// within 1 (GrassChunking.ShouldDrawChunk), built ahead within 2, freed past 3.
	const int PREFETCH = 2, KEEP = 3;

	// 24 bytes a vertex: position float3, blade normal half4 (w unused), blade uv half2.
	[StructLayout(LayoutKind.Sequential)]
	struct Vert
	{
		public Vector3 pos;
		public ushort nx, ny, nz, nw;
		public ushort u, v;
	}

	static readonly VertexAttributeDescriptor[] s_layout =
	{
		new VertexAttributeDescriptor(VertexAttribute.Position, VertexAttributeFormat.Float32, 3),
		new VertexAttributeDescriptor(VertexAttribute.Normal, VertexAttributeFormat.Float16, 4),
		new VertexAttributeDescriptor(VertexAttribute.TexCoord0, VertexAttributeFormat.Float16, 2),
	};

	const MeshUpdateFlags FLAGS = MeshUpdateFlags.DontValidateIndices | MeshUpdateFlags.DontRecalculateBounds
		| MeshUpdateFlags.DontNotifyMeshUsers | MeshUpdateFlags.DontResetBoneBounds;

	static Vert[] s_verts;
	static ushort[] s_indices;
	static readonly ushort H1 = Mathf.FloatToHalf(1f), H001 = Mathf.FloatToHalf(0.01f);

	static int s_frame = -1;
	static bool s_haveCamera;
	static int3 s_cameraChunk;
	static bool s_prefetchUsed;

	// GrassRenderer.Render() on the web player.
	public static void Render(ref Mesh mesh, GrassDataProvider provider, int3 chunk, Material material)
	{
		if (!provider) return;
		if (s_frame != Time.frameCount)
		{
			s_frame = Time.frameCount;
			s_prefetchUsed = false;
			MainCamera main = MainCamera.instance;
			s_haveCamera = main && main.cam;
			if (s_haveCamera) s_cameraChunk = GrassChunking.GetChunkFromPosition(main.cam.transform.position);
		}
		if (!s_haveCamera) return;
		int3 d = math.abs(s_cameraChunk - chunk);
		int far = math.cmax(d);
		if (far > KEEP)
		{
			Release(ref mesh);
			return;
		}
		bool draw = GrassChunking.ShouldDrawChunk(s_cameraChunk, chunk);
		if (mesh == null || provider.IsDirty())
		{
			if (draw)
			{
				Build(ref mesh, provider.GetPoints());
			}
			else if (far <= PREFETCH && !s_prefetchUsed)
			{
				s_prefetchUsed = true;
				Build(ref mesh, provider.GetPoints());
			}
		}
		if (!draw || mesh == null || !material || mesh.vertexCount == 0) return;
		RenderParams rp = new RenderParams(material)
		{
			shadowCastingMode = ShadowCastingMode.Off,
			receiveShadows = true,
			worldBounds = mesh.bounds,
		};
		// Positions are the buffer's (world) space; the procedural draw had no object matrix.
		Graphics.RenderMesh(in rp, mesh, 0, Matrix4x4.identity);
	}

	public static void Release(ref Mesh mesh)
	{
		if (mesh != null) Object.Destroy(mesh);
		mesh = null;
	}

	// A new mesh each time: it is uploaded and made unreadable, so only the GPU copy stays.
	static void Build(ref Mesh mesh, List<GrassPoint> points)
	{
		Release(ref mesh);
		mesh = new Mesh { name = "MCWebGrass", hideFlags = HideFlags.HideAndDontSave };
		if (s_verts == null)
		{
			s_verts = new Vert[MAX_GRASS * 4];
			s_indices = new ushort[MAX_GRASS * 6];
			for (int i = 0; i < MAX_GRASS; i++)
			{
				int v = i * 4, k = i * 6;
				s_indices[k] = (ushort)v;
				s_indices[k + 1] = (ushort)(v + 1);
				s_indices[k + 2] = (ushort)(v + 2);
				s_indices[k + 3] = (ushort)(v + 2);
				s_indices[k + 4] = (ushort)(v + 3);
				s_indices[k + 5] = (ushort)v;
			}
		}
		// Only MAX_GRASS blades fit the original's buffer (the most any chunk of map 193 has is 9986).
		int count = points == null ? 0 : Mathf.Min(points.Count, MAX_GRASS);
		int blades = 0;
		float3 lo = new float3(float.MaxValue), hi = new float3(float.MinValue);
		for (int i = 0; i < count; i++)
		{
			if (Blade(points[i], blades * 4, ref lo, ref hi)) blades++;
		}
		if (blades == 0) return; // kept empty, so it isn't built again
		int verts = blades * 4, indices = blades * 6;
		mesh.SetVertexBufferParams(verts, s_layout);
		mesh.SetVertexBufferData(s_verts, 0, 0, verts, 0, FLAGS);
		mesh.SetIndexBufferParams(indices, IndexFormat.UInt16);
		mesh.SetIndexBufferData(s_indices, 0, 0, indices, FLAGS);
		Bounds bounds = new Bounds((lo + hi) * 0.5f, hi - lo);
		bounds.Expand(1f); // vertex wind moves the tips up to 0.25
		mesh.SetSubMesh(0, new SubMeshDescriptor(0, indices) { bounds = bounds, vertexCount = verts }, FLAGS);
		mesh.bounds = bounds;
		mesh.UploadMeshData(true);
	}

	// One GenerateGeometry thread, without the camera-facing flip.
	static bool Blade(GrassPoint g, int at, ref float3 lo, ref float3 hi)
	{
		float3 p = g.worldPos;
		float3 n = g.normal;
		float s = math.rsqrt(n.x * n.x + n.z * n.z);
		float3 a = new float3(-n.z * s, 0f, n.x * s);
		float3 b = math.normalize(math.cross(n, a));
		// The kernel's hash of the root position.
		float h = math.frac((p.x * 90f + p.z * 360f) * 0.15465f);
		h *= h + 33.33f;
		h *= h + h;
		h = math.frac(h);
		float yaw = h * 360f * 0.017453f;
		float3 k = math.normalize(n);
		math.sincos(yaw, out float sn, out float cs);
		// b turned by yaw about k (the kernel's axis-angle matrix); n itself stays.
		float3 w = b * cs + math.cross(k, b) * sn + k * (math.dot(k, b) * (1f - cs));
		float size = g.scale * 0.5f + 0.5f;
		float3 half = w * (0.5f * size);
		float3 up = n * size;
		float3 c0 = p - half, c1 = p + half, c2 = c1 + up, c3 = c0 + up;
		if (!math.all(math.isfinite(c0)) || !math.all(math.isfinite(c2)) || !math.all(math.isfinite(c3))) return false; // NaN on the GPU too
		ushort hx = Mathf.FloatToHalf(n.x), hy = Mathf.FloatToHalf(n.y), hz = Mathf.FloatToHalf(n.z);
		s_verts[at] = new Vert { pos = c0, nx = hx, ny = hy, nz = hz, u = H1, v = H001 };
		s_verts[at + 1] = new Vert { pos = c1, nx = hx, ny = hy, nz = hz, u = H001, v = H001 };
		s_verts[at + 2] = new Vert { pos = c2, nx = hx, ny = hy, nz = hz, u = H001, v = H1 };
		s_verts[at + 3] = new Vert { pos = c3, nx = hx, ny = hy, nz = hz, u = H1, v = H1 };
		lo = math.min(lo, math.min(math.min(c0, c1), math.min(c2, c3)));
		hi = math.max(hi, math.max(math.max(c0, c1), math.max(c2, c3)));
		return true;
	}
}
