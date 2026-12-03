// Builds the MC-Web browser version of The Escapists 2.
//   Unity.exe -batchmode -quit -projectPath <project> -buildTarget WebGL
//     -executeMethod MCWebBuild.Build -mcwebOut <dir>
// The asset bundles are rebuilt for WebGL from MCWeb/Editor/bundles.txt (one
// "bundle<TAB>asset path" per line, made by build.mjs from the game's own
// bundle manifests) into <dir>/StreamingAssets/Windows/AssetBundles, where
// AssetManager fetches them.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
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
		PlayerSettings.companyName = "Team17";
		PlayerSettings.productName = "The Escapists 2";
		PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
		PlayerSettings.WebGL.decompressionFallback = false;
		PlayerSettings.WebGL.dataCaching = false;
		PlayerSettings.WebGL.nameFilesAsHashes = false;
		PlayerSettings.WebGL.linkerTarget = WebGLLinkerTarget.Wasm;
		PlayerSettings.WebGL.exceptionSupport = WebGLExceptionSupport.FullWithoutStacktrace;
		PlayerSettings.WebGL.debugSymbolMode = WebGLDebugSymbolMode.Off;
		PlayerSettings.WebGL.threadsSupport = false;
		PlayerSettings.WebGL.emscriptenArgs = "";
		PlayerSettings.WebGL.memorySize = 512;
		PlayerSettings.WebGL.powerPreference = WebGLPowerPreference.HighPerformance;
		PlayerSettings.SetScriptingBackend(BuildTargetGroup.WebGL, ScriptingImplementation.IL2CPP);
		PlayerSettings.SetIl2CppCompilerConfiguration(BuildTargetGroup.WebGL, Il2CppCompilerConfiguration.Master);
		var codeGeneration = typeof(EditorUserBuildSettings).GetProperty("il2CppCodeGeneration");
		if (codeGeneration != null) codeGeneration.SetValue(null, Enum.Parse(codeGeneration.PropertyType, "OptimizeSize"));
		PlayerSettings.SetManagedStrippingLevel(BuildTargetGroup.WebGL, ManagedStrippingLevel.Low);
		PlayerSettings.stripEngineCode = true;
		PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.WebGL, false);
		PlayerSettings.SetGraphicsAPIs(BuildTarget.WebGL, new[] { GraphicsDeviceType.OpenGLES3 });
		PlayerSettings.gpuSkinning = false;
		PlayerSettings.runInBackground = true;
		PlayerSettings.WebGL.template = "APPLICATION:Minimal";
		PlayerSettings.SplashScreen.show = false;
		PlayerSettings.usePlayerLog = false;
		PlayerSettings.SetStackTraceLogType(LogType.Log, StackTraceLogType.None);
		PlayerSettings.SetStackTraceLogType(LogType.Warning, StackTraceLogType.None);
		PlayerSettings.SetStackTraceLogType(LogType.Assert, StackTraceLogType.None);
		PlayerSettings.SetStackTraceLogType(LogType.Error, StackTraceLogType.ScriptOnly);
		PlayerSettings.SetStackTraceLogType(LogType.Exception, StackTraceLogType.ScriptOnly);
		// The game is 2D pixel art: no shadows or extras.
		QualitySettings.shadows = ShadowQuality.Disable;
		QualitySettings.softParticles = false;
		QualitySettings.realtimeReflectionProbes = false;
		// No sound at all.
		var audio = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/AudioManager.asset").FirstOrDefault();
		if (audio != null)
		{
			var so = new SerializedObject(audio);
			var disable = so.FindProperty("m_DisableAudio");
			if (disable != null) { disable.boolValue = true; so.ApplyModifiedProperties(); }
		}
	}

	// Web import settings: textures compressed (crunched DXT) at most 2048
	// pixels; pixel art keeps point filtering and no mipmaps as the game set.
	public static void Optimize()
	{
		AssetDatabase.StartAssetEditing();
		try
		{
			foreach (string guid in AssetDatabase.FindAssets("t:Texture2D", new[] { "Assets" }))
			{
				string path = AssetDatabase.GUIDToAssetPath(guid);
				if (!(AssetImporter.GetAtPath(path) is TextureImporter importer)) continue;
				TextureImporterPlatformSettings web = importer.GetPlatformTextureSettings("WebGL");
				bool font = path.Contains("Font");
				bool crunch = !font && importer.textureShape == TextureImporterShape.Texture2D;
				int size = Math.Min(importer.maxTextureSize, 2048);
				TextureImporterCompression compression = font ? TextureImporterCompression.Uncompressed : TextureImporterCompression.Compressed;
				if (web.overridden && web.maxTextureSize == size && web.crunchedCompression == crunch && web.compressionQuality == 80 && web.textureCompression == compression) continue;
				web.overridden = true;
				web.maxTextureSize = size;
				web.format = TextureImporterFormat.Automatic;
				web.textureCompression = compression;
				web.crunchedCompression = crunch;
				web.compressionQuality = 80;
				importer.SetPlatformTextureSettings(web);
				importer.SaveAndReimport();
			}
		}
		finally
		{
			AssetDatabase.StopAssetEditing();
		}
	}

	static AssetBundleBuild[] Bundles()
	{
		string list = "Assets/MCWeb/Editor/bundles.txt";
		var byName = new Dictionary<string, List<string>>();
		foreach (string line in File.ReadAllLines(list))
		{
			string[] parts = line.Split('\t');
			if (parts.Length != 2) continue;
			string path = parts[1];
			if (!File.Exists(path))
			{
				// AssetRipper writes imported fonts as .asset.
				string asAsset = Path.ChangeExtension(path, ".asset");
				if (File.Exists(asAsset)) path = asAsset;
				else { Debug.LogWarning("MCWebBuild: missing " + path); continue; }
			}
			if (!byName.TryGetValue(parts[0], out var paths)) byName[parts[0]] = paths = new List<string>();
			paths.Add(path);
		}
		return byName.Select(kv => new AssetBundleBuild { assetBundleName = kv.Key, assetNames = kv.Value.ToArray() }).ToArray();
	}

	public static void BuildBundles(string output)
	{
		string dir = Path.Combine(output, "StreamingAssets", "Windows", "AssetBundles");
		Directory.CreateDirectory(dir);
		AssetBundleBuild[] bundles = Bundles();
		Debug.Log("MCWebBuild: " + bundles.Length + " bundles");
		var manifest = BuildPipeline.BuildAssetBundles(dir, bundles, BuildAssetBundleOptions.ChunkBasedCompression | BuildAssetBundleOptions.DisableWriteTypeTree, BuildTarget.WebGL);
		if (manifest == null) { Debug.LogError("MCWebBuild: bundles failed"); EditorApplication.Exit(1); }
		foreach (string extra in Directory.GetFiles(dir, "*.manifest")) File.Delete(extra);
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
		// -mcwebPlayerOnly: keep the bundles already in <dir> (code-only changes).
		if (Arg("-mcwebPlayerOnly", null) == null) BuildBundles(output);
	}
}
