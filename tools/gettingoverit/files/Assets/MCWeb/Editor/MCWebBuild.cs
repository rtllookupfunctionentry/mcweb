// Builds the MC-Web browser version of Getting Over It.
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
		PlayerSettings.companyName = "Bennett Foddy";
		PlayerSettings.productName = "Getting Over It";
		// The page's game file is compressed as a whole, and the site keeps the
		// unpacked files in Cache Storage itself: no per-file compression and no
		// second copy in Unity's IndexedDB cache.
		PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
		PlayerSettings.WebGL.decompressionFallback = false;
		PlayerSettings.WebGL.dataCaching = false;
		PlayerSettings.WebGL.nameFilesAsHashes = false;
		PlayerSettings.WebGL.linkerTarget = WebGLLinkerTarget.Wasm;
		PlayerSettings.WebGL.exceptionSupport = WebGLExceptionSupport.ExplicitlyThrownExceptionsOnly;
		PlayerSettings.WebGL.debugSymbols = false;
		PlayerSettings.WebGL.threadsSupport = false;
		// The game was written for desktop CPUs, where casting NaN or a huge float
		// to an int gives a junk number; WebAssembly stops the whole game instead.
		// "clamp" gives a number, as on desktop.
		PlayerSettings.WebGL.emscriptenArgs = "-s BINARYEN_TRAP_MODE=clamp";
		// Initial heap; it grows as needed (up to 2 GB).
		PlayerSettings.WebGL.memorySize = 256;
		PlayerSettings.SetScriptingBackend(BuildTargetGroup.WebGL, ScriptingImplementation.IL2CPP);
		PlayerSettings.SetIl2CppCompilerConfiguration(BuildTargetGroup.WebGL, Il2CppCompilerConfiguration.Release);
		PlayerSettings.SetManagedStrippingLevel(BuildTargetGroup.WebGL, ManagedStrippingLevel.Low);
		PlayerSettings.stripEngineCode = true;
		// WebGL 2 only: no WebGL 1 shader variants.
		PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.WebGL, false);
		PlayerSettings.SetGraphicsAPIs(BuildTarget.WebGL, new[] { GraphicsDeviceType.OpenGLES3 });
		PlayerSettings.runInBackground = false;
		// The export leaves the template empty, which the WebGL build step can't read.
		PlayerSettings.WebGL.template = "APPLICATION:Minimal";
		PlayerSettings.stripUnusedMeshComponents = true;
	}

	// Web import settings: the game file is loaded into memory whole, so its
	// textures are crunched (stored small, unpacked to the same DXT the game
	// uses when they reach the GPU) and kept to 1024 at most (the pot, always on
	// screen, keeps 2048), and the audio is recompressed and loaded when each
	// clip first plays.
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
				bool volume = importer.textureShape == TextureImporterShape.Texture3D;
				// Crunch is for flat textures only (the cubemaps stay plain DXT).
				bool crunch = importer.textureShape == TextureImporterShape.Texture2D;
				int size = volume ? 16384 : Math.Min(importer.maxTextureSize, path.StartsWith("Assets/Resources/CastIron_") ? 2048 : 1024);
				TextureImporterFormat format = volume ? TextureImporterFormat.R8 : TextureImporterFormat.Automatic;
				int quality = importer.textureType == TextureImporterType.NormalMap ? 60 : 50;
				if (web.overridden && web.maxTextureSize == size && web.format == format && web.crunchedCompression == crunch && (volume || web.compressionQuality == quality)) continue;
				web.overridden = true;
				web.maxTextureSize = size;
				web.format = format;
				web.textureCompression = volume ? TextureImporterCompression.Uncompressed : TextureImporterCompression.Compressed;
				web.crunchedCompression = crunch;
				web.compressionQuality = quality;
				importer.SetPlatformTextureSettings(web);
				if (volume) importer.maxTextureSize = size;
				importer.SaveAndReimport();
			}
			foreach (string guid in AssetDatabase.FindAssets("t:AudioClip", new[] { "Assets" }))
			{
				if (!(AssetImporter.GetAtPath(AssetDatabase.GUIDToAssetPath(guid)) is AudioImporter importer)) continue;
				// Every clip loads in the background when it first plays: the browser
				// keeps decoded sound as raw samples, so preloading all 400 would cost
				// hundreds of MB (and Unity can't preload a compressed clip for WebGL:
				// "Cannot load audio data").
				AudioImporterSampleSettings web = importer.GetOverrideSampleSettings("WebGL");
				if (importer.ContainsSampleSettingsOverride("WebGL") && web.quality == 0.5f && web.loadType == AudioClipLoadType.CompressedInMemory
					&& web.sampleRateSetting == AudioSampleRateSetting.PreserveSampleRate && !importer.preloadAudioData && importer.loadInBackground) continue;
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
