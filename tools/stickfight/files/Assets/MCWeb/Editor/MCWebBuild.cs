// Builds the MC-Web browser version of Stick Fight: The Game.
//   Unity.exe -batchmode -quit -projectPath <project> -buildTarget WebGL
//     -executeMethod MCWebBuild.Build -mcwebOut <dir>
using System;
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
		PlayerSettings.companyName = "Landfall Games";
		PlayerSettings.productName = "Stick Fight: The Game";
		// The page's game file is compressed as a whole, and the site keeps the
		// unpacked files in Cache Storage itself: no per-file compression and no
		// second copy in Unity's IndexedDB cache.
		PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
		PlayerSettings.WebGL.decompressionFallback = false;
		PlayerSettings.WebGL.dataCaching = false;
		PlayerSettings.WebGL.nameFilesAsHashes = false;
		PlayerSettings.WebGL.linkerTarget = WebGLLinkerTarget.Wasm;
		// The game's code catches the exceptions it expects and Unity logs the
		// rest and carries on; WebAssembly does either only with this on.
		PlayerSettings.WebGL.exceptionSupport = WebGLExceptionSupport.FullWithoutStacktrace;
		PlayerSettings.WebGL.debugSymbolMode = WebGLDebugSymbolMode.Off;
		PlayerSettings.WebGL.threadsSupport = false;
		PlayerSettings.WebGL.emscriptenArgs = "";
		PlayerSettings.WebGL.memorySize = 256;
		PlayerSettings.WebGL.powerPreference = WebGLPowerPreference.HighPerformance;
		PlayerSettings.SetScriptingBackend(BuildTargetGroup.WebGL, ScriptingImplementation.IL2CPP);
		PlayerSettings.SetIl2CppCompilerConfiguration(BuildTargetGroup.WebGL, Il2CppCompilerConfiguration.Master);
		var codeGeneration = typeof(EditorUserBuildSettings).GetProperty("il2CppCodeGeneration");
		if (codeGeneration != null) codeGeneration.SetValue(null, Enum.Parse(codeGeneration.PropertyType, "OptimizeSpeed"));
		PlayerSettings.SetAdditionalIl2CppArgs("");
		PlayerSettings.SetManagedStrippingLevel(BuildTargetGroup.WebGL, ManagedStrippingLevel.Low);
		PlayerSettings.stripEngineCode = true;
		PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.WebGL, false);
		PlayerSettings.SetGraphicsAPIs(BuildTarget.WebGL, new[] { GraphicsDeviceType.OpenGLES3 });
		PlayerSettings.gpuSkinning = false;
		PlayerSettings.stripUnusedMeshComponents = true;
		// Online play keeps running when the tab is in the background (a host
		// that paused would stall everyone).
		PlayerSettings.runInBackground = true;
		PlayerSettings.WebGL.template = "APPLICATION:Minimal";
		PlayerSettings.SplashScreen.show = false;
		PlayerSettings.usePlayerLog = false;
		PlayerSettings.SetStackTraceLogType(LogType.Log, StackTraceLogType.None);
		PlayerSettings.SetStackTraceLogType(LogType.Warning, StackTraceLogType.None);
		PlayerSettings.SetStackTraceLogType(LogType.Assert, StackTraceLogType.None);
		PlayerSettings.SetStackTraceLogType(LogType.Error, StackTraceLogType.ScriptOnly);
		PlayerSettings.SetStackTraceLogType(LogType.Exception, StackTraceLogType.ScriptOnly);
	}

	// Web import settings: textures crunched (small in the game file, unpacked
	// to DXT for the GPU) and at most 2048 pixels, except font atlases (text
	// edges come from their exact values); audio a little smaller.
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
				bool font = path.Contains(" SDF") || path.Contains("Font");
				bool crunch = !font && importer.textureShape == TextureImporterShape.Texture2D;
				int size = Math.Min(importer.maxTextureSize, 2048);
				int quality = importer.textureType == TextureImporterType.NormalMap ? 60 : 70;
				TextureImporterCompression compression = font ? TextureImporterCompression.Uncompressed : TextureImporterCompression.Compressed;
				if (web.overridden && web.maxTextureSize == size && web.crunchedCompression == crunch && web.compressionQuality == quality && web.textureCompression == compression) continue;
				web.overridden = true;
				web.maxTextureSize = size;
				web.format = TextureImporterFormat.Automatic;
				web.textureCompression = compression;
				web.crunchedCompression = crunch;
				web.compressionQuality = quality;
				importer.SetPlatformTextureSettings(web);
				importer.SaveAndReimport();
			}
			foreach (string guid in AssetDatabase.FindAssets("t:AudioClip", new[] { "Assets" }))
			{
				string path = AssetDatabase.GUIDToAssetPath(guid);
				if (!(AssetImporter.GetAtPath(path) is AudioImporter importer)) continue;
				AudioImporterSampleSettings web = importer.GetOverrideSampleSettings("WebGL");
				if (importer.ContainsSampleSettingsOverride("WebGL") && web.quality == 0.6f) continue;
				web.compressionFormat = AudioCompressionFormat.AAC;
				web.quality = 0.6f;
				importer.SetOverrideSampleSettings("WebGL", web);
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
		// Without the TextMeshPro DLL's scripts in the Editor, the build drops
		// every text in the game (and the code that writes to one, like
		// the Online room's door counter, throws every frame). Stop instead.
		const string tmp = "Assets/Plugins/TextMeshPro-1.0.55.56.0b9.dll";
		if (!AssetDatabase.LoadAllAssetsAtPath(tmp).OfType<MonoScript>().Any(s => s.GetClass() != null && s.GetClass().FullName == "TMPro.TextMeshProUGUI"))
		{
			Debug.LogError("MCWebBuild: TextMeshPro's scripts aren't loaded in the Editor (" + tmp + ": its .meta must have Editor enabled; webpatch.mjs sets it).");
			EditorApplication.Exit(1);
			return;
		}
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
