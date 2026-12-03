// Builds the MC-Web browser version of Plague Inc: Evolved.
//   Unity.exe -batchmode -quit -projectPath <project> -buildTarget WebGL
//     -executeMethod MCWebBuild.Build -mcwebOut <dir>
using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;
using UnityEngine.Rendering;

public static class MCWebBuild
{
	static string Arg(string name, string fallback)
	{
		string[] args = Environment.GetCommandLineArgs();
		int at = Array.IndexOf(args, name);
		return at >= 0 && at + 1 < args.Length ? args[at + 1] : fallback;
	}

	public static void Settings()
	{
		// AssetRipper 2.0.0 can't read this game's player settings (Unity 6.3),
		// so the ones that matter are set here, as the game has them
		// (globalgamemanagers): names, version (shown in the menus), and gamma
		// colour.
		PlayerSettings.companyName = "Ndemic Creations";
		PlayerSettings.productName = "Plague Inc Evolved";
		PlayerSettings.bundleVersion = Arg("-mcwebVersion", "1.24.0.8");
		PlayerSettings.colorSpace = ColorSpace.Gamma;
		// The emulator glue (MCWebPlague.cs) and the data classes' MCWebAddr().
		PlayerSettings.allowUnsafeCode = true;
		// The page's game file is compressed as a whole, and the site keeps the
		// unpacked files in Cache Storage itself: no per-file compression and no
		// second copy in Unity's IndexedDB cache.
		PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
		PlayerSettings.WebGL.decompressionFallback = false;
		PlayerSettings.WebGL.dataCaching = false;
		PlayerSettings.WebGL.nameFilesAsHashes = false;
		// The game catches exceptions it expects (files that aren't there, bad
		// data); WebAssembly can only catch them with this on.
		PlayerSettings.WebGL.exceptionSupport = WebGLExceptionSupport.FullWithoutStacktrace;
		PlayerSettings.WebGL.threadsSupport = false;
		PlayerSettings.SetIl2CppCompilerConfiguration(NamedBuildTarget.WebGL, Il2CppCompilerConfiguration.Release);
		// The emulator runs the whole disease simulation: compiled for speed.
		UnityEditor.WebGL.UserBuildSettings.codeOptimization = UnityEditor.WebGL.WasmCodeOptimization.RuntimeSpeed;
		// link.xml keeps every field of the data the emulated DLL works on.
		PlayerSettings.SetManagedStrippingLevel(NamedBuildTarget.WebGL, ManagedStrippingLevel.Low);
		PlayerSettings.stripEngineCode = true;
		PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.WebGL, false);
		PlayerSettings.SetGraphicsAPIs(BuildTarget.WebGL, new[] { GraphicsDeviceType.OpenGLES3 });
		// A single-player game: it may pause in a background tab.
		PlayerSettings.runInBackground = false;
		PlayerSettings.WebGL.template = "APPLICATION:Minimal";
		PlayerSettings.stripUnusedMeshComponents = true;
	}

	// Web import settings: textures crunched (small in the game file, unpacked
	// to DXT for the GPU) at their own size. NGUI's atlases (up to 4096) find
	// their sprites by pixel position, so no texture is made smaller.
	public static void Optimize()
	{
		AssetDatabase.StartAssetEditing();
		try
		{
			foreach (string guid in AssetDatabase.FindAssets("t:Texture", new[] { "Assets" }))
			{
				string path = AssetDatabase.GUIDToAssetPath(guid);
				if (!(AssetImporter.GetAtPath(path) is TextureImporter importer)) continue;
				TextureImporterPlatformSettings web = importer.GetPlatformTextureSettings("WebGL");
				bool crunch = importer.textureShape == TextureImporterShape.Texture2D;
				int size = importer.maxTextureSize;
				int quality = importer.textureType == TextureImporterType.NormalMap ? 70 : 80;
				if (web.overridden && web.maxTextureSize == size && web.crunchedCompression == crunch && web.compressionQuality == quality) continue;
				web.overridden = true;
				web.maxTextureSize = size;
				web.format = TextureImporterFormat.Automatic;
				web.textureCompression = TextureImporterCompression.Compressed;
				web.crunchedCompression = crunch;
				web.compressionQuality = quality;
				importer.SetPlatformTextureSettings(web);
				importer.SaveAndReimport();
			}
		}
		finally
		{
			AssetDatabase.StopAssetEditing();
		}
	}

	public static void Build()
	{
		string output = Arg("-mcwebOut", Path.GetFullPath("../build-web"));
		Settings();
		Optimize();
		string[] scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
		Debug.Log("MCWebBuild: scenes " + string.Join(", ", scenes));
		BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
		{
			scenes = scenes,
			locationPathName = output,
			target = BuildTarget.WebGL,
			options = BuildOptions.None,
		});
		Debug.Log($"MCWebBuild: {report.summary.result}, {report.summary.totalSize / 1048576} MB, {report.summary.totalErrors} errors, {report.summary.totalTime}");
		if (report.summary.result != BuildResult.Succeeded) EditorApplication.Exit(1);
	}
}
