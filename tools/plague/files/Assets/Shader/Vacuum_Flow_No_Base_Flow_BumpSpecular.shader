// Rewritten for the browser build from the game's compiled D3D11 shader.
Shader "Vacuum/Flow/No_Base/Flow_BumpSpecular"
{
	Properties
	{
		_SpecColor ("Flow Specular Color (A)", Color) = (0.5,0.5,0.5,1)
		_Shininess ("Flow Shininess", Range(0,10)) = 6
		_FlowColor ("Flow Color (A)", Color) = (1,1,1,1)
		_FlowTexture ("Flow Texture", 2D) = "" {}
		_FlowBump ("Flow Bump", 2D) = "" {}
		_FlowMap ("FlowMap (RG) Alpha (B) Gradient (A)", 2D) = "" {}
		_RevealSize ("Flow Reveal Size", Range(-1,1)) = 1
		_RevealPow ("Reveal Pow", Range(1,128)) = 1
		_Strength ("Noise strength", Range(0,10)) = 0
		_Noise ("Flow Noise (R)", 2D) = "" {}
		_Emission ("Flow Emission", Range(0,2)) = 0
	}
	SubShader
	{
		LOD 400
		Tags { "Queue" = "Transparent" "IgnoreProjector" = "True" "RenderType" = "Transparent" "FlowTag" = "Flow" }
		ColorMask RGB
		Offset -1, 1

		CGPROGRAM
		#pragma surface surf BlinnPhong alpha:blend
		#pragma target 3.0
		fixed4 _FlowColor;
		sampler2D _FlowTexture;
		sampler2D _FlowMap;
		sampler2D _Noise;
		float _RevealSize;
		float _RevealPow;
		float _Strength;
		float _Emission;
		// set by the flow script: x/y = the two phase offsets, z = time in the phase
		float _PhaseLength;
		float4 _FlowMapOffset;
		sampler2D _FlowBump;
		half _Shininess;
		struct Input
		{
			float2 uv_FlowTexture;
			float2 uv_FlowBump;
			float2 uv_FlowMap;
			float2 uv_Noise;
		};
		void surf (Input IN, inout SurfaceOutput o)
		{
			fixed4 fm = tex2D(_FlowMap, IN.uv_FlowMap);
			// 8-bit flow maps store "no flow" as 129/255, 128/255
			float2 flow = fm.rg * 2.0 - float2(1.011765, 1.003922);
			float reveal = pow(saturate(fm.a + _RevealSize), _RevealPow) * fm.b;
			float n = tex2D(_Noise, IN.uv_Noise).r;
			float4 offs = n * _Strength + _FlowMapOffset.xxyy;
			float blend = max(abs(_PhaseLength - _FlowMapOffset.z) / _PhaseLength, 0.0);
			fixed3 t0 = tex2D(_FlowTexture, flow * offs.xy + IN.uv_FlowTexture).rgb;
			fixed3 t1 = tex2D(_FlowTexture, flow * offs.zw + IN.uv_FlowTexture).rgb;
			fixed4 b0 = tex2D(_FlowBump, flow * offs.xy + IN.uv_FlowBump);
			fixed4 b1 = tex2D(_FlowBump, flow * offs.zw + IN.uv_FlowBump);
			fixed4 bump = lerp(b0, b1, blend);
			float alpha = reveal * _FlowColor.a;
			o.Albedo = lerp(t0, t1, blend) * alpha * _FlowColor.rgb;
			o.Normal = UnpackNormal(bump);
			o.Gloss = reveal * bump.r * _SpecColor.a;
			o.Specular = _Shininess;
			o.Emission = o.Albedo * _Emission;
			o.Alpha = alpha;
		}
		ENDCG
	}
	Fallback "Transparent/VertexLit"
}
