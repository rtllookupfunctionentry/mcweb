// Leaves out shader variants the browser build never runs. Unity 2020.3 unpacks
// every variant of a shader when it loads it, so each one costs memory.
using System.Collections.Generic;
using UnityEditor.Build;
using UnityEditor.Rendering;
using UnityEngine;
using UnityEngine.Rendering;

class MCWebShaderStrip : IPreprocessShaders
{
	public int callbackOrder => 0;

	public void OnProcessShader(Shader shader, ShaderSnippetData snippet, IList<ShaderCompilerData> data)
	{
		// Every camera renders forward, so the deferred passes never run.
		if (snippet.passType == PassType.Deferred || snippet.passType == PassType.LightPrePassBase || snippet.passType == PassType.LightPrePassFinal)
			data.Clear();
	}
}
