// MC-Web: the Standard Assets global fog image effect (AssetRipper exports
// only a placeholder), matching the game's compiled shader and its
// GlobalFog.cs: scene fog by distance and/or height from the depth buffer.
// Pass 0: distance + height, 1: distance, 2: height.
Shader "Hidden/GlobalFog" {
	Properties {
		_MainTex ("Base (RGB)", 2D) = "black" {}
	}

	CGINCLUDE
	#include "UnityCG.cginc"

	sampler2D _MainTex;
	UNITY_DECLARE_DEPTH_TEXTURE(_CameraDepthTexture);
	float4 _MainTex_TexelSize;
	// x = fog height, y = camera y - fog height, z = 1 when the camera is in the fog, w = density / 2
	float4 _HeightParams;
	// x = -start distance, y = the depth that counts as sky (1 = keep the sky clear)
	float4 _DistanceParams;
	int4 _SceneFogMode; // x = fog mode, y = radial distance
	float4 _SceneFogParams;
	float4x4 _FrustumCornersWS;
	float4 _CameraWS;

	struct v2f {
		float4 pos : SV_POSITION;
		float2 uv : TEXCOORD0;
		float2 uv_depth : TEXCOORD1;
		float4 interpolatedRay : TEXCOORD2;
	};

	v2f vert(appdata_img v) {
		v2f o;
		v.vertex.z = 0.1;
		o.pos = UnityObjectToClipPos(v.vertex);
		o.uv = v.texcoord.xy;
		o.uv_depth = v.texcoord.xy;
		#if UNITY_UV_STARTS_AT_TOP
		if (_MainTex_TexelSize.y < 0)
			o.uv.y = 1 - o.uv.y;
		#endif
		int corner = (int)(v.texcoord.x + 2 * o.uv.y);
		o.interpolatedRay = _FrustumCornersWS[corner];
		o.interpolatedRay.w = corner;
		return o;
	}

	half ComputeFogFactor(float coord) {
		float fog = 0.0;
		if (_SceneFogMode.x == 1) fog = coord * _SceneFogParams.z + _SceneFogParams.w;
		if (_SceneFogMode.x == 2) fog = exp2(-_SceneFogParams.y * coord);
		if (_SceneFogMode.x == 3) { fog = _SceneFogParams.x * coord; fog = exp2(-fog * fog); }
		return saturate(fog);
	}

	float ComputeDistance(float3 camDir, float zdepth) {
		float dist = _SceneFogMode.y == 1 ? length(camDir) : zdepth * _ProjectionParams.z;
		// Built-in fog starts at the near plane.
		return dist - _ProjectionParams.y;
	}

	// Linear half-space fog (Lengyel, "Unified Distance Formulas for Halfspace Fog").
	float ComputeHalfSpace(float3 wsDir) {
		float3 P = _CameraWS.xyz + wsDir;
		float k = _HeightParams.z;
		float FdotP = P.y - _HeightParams.x;
		float c1 = k * (FdotP + _HeightParams.y);
		float c2 = (1 - 2 * k) * FdotP;
		float g = min(c2, 0.0);
		return -length(_HeightParams.w * wsDir) * (c1 - g * g / abs(wsDir.y + 1.0e-5f));
	}

	half4 ComputeFog(v2f i, bool distance, bool height) {
		half4 sceneColor = tex2D(_MainTex, UnityStereoTransformScreenSpaceTex(i.uv));
		float rawDepth = SAMPLE_DEPTH_TEXTURE(_CameraDepthTexture, UnityStereoTransformScreenSpaceTex(i.uv_depth));
		float depth = Linear01Depth(rawDepth);
		float4 wsDir = depth * i.interpolatedRay;
		float g = _DistanceParams.x;
		if (distance) g += ComputeDistance(wsDir.xyz, depth);
		if (height) g += ComputeHalfSpace(wsDir.xyz);
		half fog = ComputeFogFactor(max(0.0, g));
		if (depth == _DistanceParams.y) fog = 1.0;
		return lerp(unity_FogColor, sceneColor, fog);
	}
	ENDCG

	SubShader {
		ZTest Always Cull Off ZWrite Off Fog { Mode Off }
		Pass {
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			half4 frag(v2f i) : SV_Target { return ComputeFog(i, true, true); }
			ENDCG
		}
		Pass {
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			half4 frag(v2f i) : SV_Target { return ComputeFog(i, true, false); }
			ENDCG
		}
		Pass {
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			half4 frag(v2f i) : SV_Target { return ComputeFog(i, false, true); }
			ENDCG
		}
	}
	Fallback off
}
