// Builds the MC-Web browser version of PEAK.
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
		// so the ones that matter are set here, as the game has them (app.info,
		// version.txt; URP renders in linear colour).
		PlayerSettings.companyName = "LandCrab";
		PlayerSettings.productName = "PEAK";
		PlayerSettings.bundleVersion = Arg("-mcwebVersion", "3.1.0");
		PlayerSettings.colorSpace = ColorSpace.Linear;
		PlayerSettings.allowUnsafeCode = true;
		// The page's game file is compressed as a whole, and the site keeps the
		// unpacked files in Cache Storage itself: no per-file compression and no
		// second copy in Unity's IndexedDB cache.
		PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
		PlayerSettings.WebGL.decompressionFallback = false;
		PlayerSettings.WebGL.dataCaching = false;
		PlayerSettings.WebGL.nameFilesAsHashes = false;
		PlayerSettings.WebGL.exceptionSupport = WebGLExceptionSupport.FullWithoutStacktrace;
		PlayerSettings.WebGL.threadsSupport = false;
		// A 3D game with big maps: let the heap grow to the 4 GB WebAssembly allows.
		PlayerSettings.WebGL.initialMemorySize = 512;
		PlayerSettings.WebGL.maximumMemorySize = 4096;
		PlayerSettings.WebGL.memoryGrowthMode = WebGLMemoryGrowthMode.Geometric;
		PlayerSettings.SetIl2CppCompilerConfiguration(NamedBuildTarget.WebGL, Il2CppCompilerConfiguration.Release);
		// RuntimeSpeed by default. With a map, Unity still holds ~4.3 GB while the
		// linker optimizes and a 16 GB PC runs out: -mcwebCodeOpt BuildTimes links
		// light, and build.mjs runs binaryen's wasm-opt on the result after Unity exits.
		UnityEditor.WebGL.UserBuildSettings.codeOptimization = (UnityEditor.WebGL.WasmCodeOptimization)Enum.Parse(typeof(UnityEditor.WebGL.WasmCodeOptimization), Arg("-mcwebCodeOpt", "RuntimeSpeed"));
		PlayerSettings.SetManagedStrippingLevel(NamedBuildTarget.WebGL, ManagedStrippingLevel.Minimal);
		PlayerSettings.stripEngineCode = true;
		PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.WebGL, false);
		PlayerSettings.SetGraphicsAPIs(BuildTarget.WebGL, new[] { GraphicsDeviceType.OpenGLES3 });
		PlayerSettings.runInBackground = true;
		PlayerSettings.WebGL.template = "APPLICATION:Minimal";
		PlayerSettings.stripUnusedMeshComponents = true;
		PlayerSettings.gpuSkinning = false;
		// Not prebaked: with map 193 the build runs out of memory (webpatch titleColliders).
		PlayerSettings.bakeCollisionMeshes = false;
	}

	// Web import settings: textures crunched (small in the game file, unpacked
	// to DXT for the GPU), at most 1024 (the map's own: 512).
	public static void Optimize()
	{
		int max = int.Parse(Arg("-mcwebMaxTexture", "1024"));
		int mapMax = int.Parse(Arg("-mcwebMaxMapTexture", "512")); // Assets/Maps (webpatch MAP_TEXTURE_MAX)
		// Sprite sheets keep their size (webpatch spriteSheetGuids): the Sprite
		// assets' rects are in the sheet's pixels.
		var sheets = new System.Collections.Generic.HashSet<string>();
		var texRef = new System.Text.RegularExpressions.Regex(@"\n    texture: \{fileID: \d+, guid: (\w+)");
		foreach (string dir in Directory.GetDirectories("Assets", "Sprite", SearchOption.AllDirectories))
			foreach (string file in Directory.GetFiles(dir, "*.asset"))
			{
				var m = texRef.Match(File.ReadAllText(file));
				if (m.Success) sheets.Add(m.Groups[1].Value);
			}
		AssetDatabase.StartAssetEditing();
		try
		{
			foreach (string guid in AssetDatabase.FindAssets("t:Texture", new[] { "Assets" }))
			{
				string path = AssetDatabase.GUIDToAssetPath(guid);
				if (!(AssetImporter.GetAtPath(path) is TextureImporter importer)) continue;
				TextureImporterPlatformSettings web = importer.GetPlatformTextureSettings("WebGL");
				bool crunch = Arg("-mcwebCrunch", "0") == "1" && importer.textureShape == TextureImporterShape.Texture2D;
				int size = sheets.Contains(guid) ? importer.maxTextureSize : Math.Min(importer.maxTextureSize, path.StartsWith("Assets/Maps/") ? mapMax : max);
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

	// Only opens the project (imports, compiles): to find errors fast.
	public static void Check()
	{
		Debug.Log("MCWebBuild: project opened and compiled");
	}

	public static void Build()
	{
		string output = Arg("-mcwebOut", Path.GetFullPath("../build-web"));
		Settings();
		if (Arg("-mcwebNoOptimize", "0") != "1") Optimize();
		string[] scenes = EditorBuildSettings.scenes.Where(s => s.enabled && File.Exists(s.path)).Select(s => s.path).ToArray();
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
