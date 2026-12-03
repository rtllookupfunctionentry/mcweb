// MC-Web's generic Unity WebGL build (copied into Assets/MCWeb/Editor by tools/porting).
//   Unity.exe -batchmode -quit -projectPath <project> -buildTarget WebGL
//     -executeMethod MCWebBuild.Build -mcwebOut <dir> [-mcwebName N] [-mcwebCompany C] [-mcwebMaxTexture 1024]
// Settings learned from Getting Over It, Stick Fight, The Escapists 2 and PEAK:
//  - no Unity compression and no Unity data cache: the site gzips the whole game file and keeps
//    the unpacked files in Cache Storage itself
//  - WebGL 2 only, IL2CPP release, low stripping (AssetRipper projects break on high stripping)
//  - textures capped (default 1024) and crunched; audio Vorbis 0.5, loaded in the background
//    (preloading compressed clips fails on WebGL: "Cannot load audio data")
//  - no preloaded shader variant collections (PEAK's title froze 110 s linking 575 GL programs)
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
		PlayerSettings.productName = Arg("-mcwebName", PlayerSettings.productName);
		PlayerSettings.companyName = Arg("-mcwebCompany", PlayerSettings.companyName);
		PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
		PlayerSettings.WebGL.decompressionFallback = false;
		PlayerSettings.WebGL.dataCaching = false;
		PlayerSettings.WebGL.nameFilesAsHashes = false;
		PlayerSettings.WebGL.exceptionSupport = WebGLExceptionSupport.ExplicitlyThrownExceptionsOnly;
		PlayerSettings.WebGL.debugSymbols = false;
		PlayerSettings.WebGL.threadsSupport = false;
#if !UNITY_2021_2_OR_NEWER
		PlayerSettings.WebGL.linkerTarget = WebGLLinkerTarget.Wasm;
		// Desktop C# turns NaN/huge float->int casts into junk numbers; old WebAssembly traps
		// and stops the game. "clamp" behaves like desktop (Getting Over It needed it).
		PlayerSettings.WebGL.emscriptenArgs = "-s BINARYEN_TRAP_MODE=clamp";
#endif
		PlayerSettings.WebGL.memorySize = 256;
		PlayerSettings.SetScriptingBackend(BuildTargetGroup.WebGL, ScriptingImplementation.IL2CPP);
		PlayerSettings.SetIl2CppCompilerConfiguration(BuildTargetGroup.WebGL, Il2CppCompilerConfiguration.Release);
		PlayerSettings.SetManagedStrippingLevel(BuildTargetGroup.WebGL, ManagedStrippingLevel.Low);
		PlayerSettings.stripEngineCode = true;
		PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.WebGL, false);
		PlayerSettings.SetGraphicsAPIs(BuildTarget.WebGL, new[] { GraphicsDeviceType.OpenGLES3 });
		PlayerSettings.runInBackground = false;
		// AssetRipper leaves the template empty, which the WebGL build step can't read.
		PlayerSettings.WebGL.template = "APPLICATION:Minimal";
		PlayerSettings.stripUnusedMeshComponents = true;
		PlayerSettings.SetPreloadedAssets(PlayerSettings.GetPreloadedAssets().Where(a => a != null && !(a is ShaderVariantCollection)).ToArray());
		// Unity 2019.3+ projects using the new Input System need "Both" or "New" here, not "Old".
	}

	public static void Optimize()
	{
		int max = int.Parse(Arg("-mcwebMaxTexture", "1024"));
		// Every texture a Sprite is cut from (AssetRipper writes sprites as separate assets, so the
		// texture's own import type doesn't say it).
		var sheets = new System.Collections.Generic.HashSet<string>();
		foreach (string guid in AssetDatabase.FindAssets("t:Sprite", new[] { "Assets" }))
			foreach (Sprite s in AssetDatabase.LoadAllAssetsAtPath(AssetDatabase.GUIDToAssetPath(guid)).OfType<Sprite>())
				if (s != null && s.texture != null) sheets.Add(AssetDatabase.GetAssetPath(s.texture));
		AssetDatabase.StartAssetEditing();
		try
		{
			foreach (string guid in AssetDatabase.FindAssets("t:Texture", new[] { "Assets" }))
			{
				string path = AssetDatabase.GUIDToAssetPath(guid);
				if (!(AssetImporter.GetAtPath(path) is TextureImporter importer)) continue;
				TextureImporterPlatformSettings web = importer.GetPlatformTextureSettings("WebGL");
				bool flat = importer.textureShape == TextureImporterShape.Texture2D;
				// Sprite sheets keep their size: AssetRipper's sprites store their rects in sheet
				// pixels, and a smaller sheet cuts every sprite in the wrong place (PEAK build 4).
				bool sheet = importer.textureType == TextureImporterType.Sprite || sheets.Contains(path);
				int size = sheet ? importer.maxTextureSize : Math.Min(importer.maxTextureSize, max);
				if (web.overridden && web.maxTextureSize == size && web.crunchedCompression == flat) continue;
				web.overridden = true;
				web.maxTextureSize = size;
				web.format = TextureImporterFormat.Automatic;
				web.textureCompression = TextureImporterCompression.Compressed;
				web.crunchedCompression = flat;
				web.compressionQuality = importer.textureType == TextureImporterType.NormalMap ? 60 : 50;
				importer.SetPlatformTextureSettings(web);
				importer.SaveAndReimport();
			}
			foreach (string guid in AssetDatabase.FindAssets("t:AudioClip", new[] { "Assets" }))
			{
				if (!(AssetImporter.GetAtPath(AssetDatabase.GUIDToAssetPath(guid)) is AudioImporter importer)) continue;
				AudioImporterSampleSettings web = importer.GetOverrideSampleSettings("WebGL");
				web.compressionFormat = AudioCompressionFormat.Vorbis;
				web.quality = 0.5f;
				web.loadType = AudioClipLoadType.CompressedInMemory;
				web.sampleRateSetting = AudioSampleRateSetting.PreserveSampleRate;
				importer.SetOverrideSampleSettings("WebGL", web);
				importer.preloadAudioData = false;
				importer.loadInBackground = true;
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
		if (scenes.Length == 0)
			scenes = AssetDatabase.FindAssets("t:Scene", new[] { "Assets" }).Select(AssetDatabase.GUIDToAssetPath).ToArray();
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
