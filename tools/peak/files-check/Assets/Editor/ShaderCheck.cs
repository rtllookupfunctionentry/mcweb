// Compiles every pass of every shader under Assets/Shader for WebGL (GLES3),
// with each keyword alone and none, and writes the errors to shadercheck.txt.
// (PEAK: URP 17.3 shaders; multi_compile_fragment/_vertex/_local lists count too.)
//   Unity.exe -batchmode -quit -projectPath <check project> -buildTarget WebGL -executeMethod ShaderCheck.Run
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Rendering;
using UnityEngine;
using UnityEngine.Rendering;

public static class ShaderCheck
{
	public static void Run()
	{
		AssetDatabase.Refresh(ImportAssetOptions.ForceSynchronousImport);
		var lines = new List<string>();
		int bad = 0, total = 0;
		foreach (string guid in AssetDatabase.FindAssets("t:Shader", new[] { "Assets/Shader" }))
		{
			string path = AssetDatabase.GUIDToAssetPath(guid);
			Shader shader = AssetDatabase.LoadAssetAtPath<Shader>(path);
			foreach (ShaderMessage m in ShaderUtil.GetShaderMessages(shader))
				if (m.severity == ShaderCompilerMessageSeverity.Error) { lines.Add($"{shader.name}: import: {m.message} (line {m.line})"); bad++; }
			ShaderData data = ShaderUtil.GetShaderData(shader);
			for (int s = 0; s < data.SubshaderCount; s++)
			{
				ShaderData.Subshader sub = data.GetSubshader(s);
				for (int p = 0; p < sub.PassCount; p++)
				{
					ShaderData.Pass pass = sub.GetPass(p);
					var sets = new List<string[]> { new string[0] };
					foreach (string kw in Keywords(pass.SourceCode)) sets.Add(new[] { kw });
					foreach (string[] kws in sets)
						foreach (ShaderType type in new[] { ShaderType.Vertex, ShaderType.Fragment })
						{
							total++;
							ShaderData.VariantCompileInfo info = pass.CompileVariant(type, kws, ShaderCompilerPlatform.GLES3x, BuildTarget.WebGL);
							if (info.Success) continue;
							bad++;
							foreach (ShaderMessage m in info.Messages)
								if (m.severity == ShaderCompilerMessageSeverity.Error)
									lines.Add($"{shader.name} sub {s} pass {p} {type} [{string.Join(" ", kws)}]: {m.message} (line {m.line})");
						}
				}
			}
		}
		lines.Insert(0, $"{total} compiles, {bad} failed");
		File.WriteAllLines("shadercheck.txt", lines);
		Debug.Log("ShaderCheck: " + lines[0]);
	}

	static IEnumerable<string> Keywords(string source)
	{
		var found = new HashSet<string>();
		foreach (string line in source.Split('\n'))
		{
			string t = line.Trim();
			if (!t.StartsWith("#pragma shader_feature") && !t.StartsWith("#pragma multi_compile")) continue;
			foreach (string w in t.Split(' ', '\t').Skip(2)) if (w.Length > 0 && w != "_" && !w.StartsWith("__")) found.Add(w);
		}
		return found;
	}
}
