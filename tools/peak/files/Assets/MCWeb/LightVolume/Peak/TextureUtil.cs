// PEAK's LightVolume.Runtime (decompiled from the game's DLL) for the web build:
// the editor-only light baker (Unified Ray Tracing, not built for WebGL) is left out there.
using UnityEngine;
using UnityEngine.Profiling;

namespace Peak
{

public static class TextureUtil
{
	public static long GetSizeOnDisk(Texture2D texture)
	{
		return Profiler.GetRuntimeMemorySizeLong(texture);
	}
}
}
