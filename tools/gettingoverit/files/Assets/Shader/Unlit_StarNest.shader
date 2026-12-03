// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). Pablo Roman Andrioli's "Star Nest" volumetric
// starfield (MIT licence), with the constants the game's build used.
Shader "Unlit/StarNest" {
	Properties {
		_FormuParam ("Formula Param", Float) = 0.53
		_Iterations ("Iterations", Float) = 15
		_VolSteps ("Volume Steps", Float) = 10
		_Speed ("Speed", Float) = 0.01
		_Zoom ("Zoom", Float) = 1.8
		_Brightness ("Brightness", Float) = 0.0025
		_Darkmatter ("Darkmatter", Float) = 0.3
		_Distfading ("DistFading", Float) = 0.43
		_Saturation ("Saturation", Float) = 0.85
		_StepSize ("StepSize", Float) = 0.3
		_Tile ("Tile", Float) = 0.85
	}
	SubShader {
		Tags { "Queue"="Geometry-1" "RenderType"="Opaque" }
		LOD 100
		Pass {
			Blend One One
			ZTest Always
			Cull Off
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			float _FormuParam, _Iterations, _VolSteps, _Speed, _Zoom, _Brightness, _Darkmatter, _Distfading, _Saturation, _StepSize, _Tile;

			struct v2f { float2 uv : TEXCOORD0; float4 pos : SV_POSITION; };

			v2f vert(float4 vertex : POSITION, float2 uv : TEXCOORD0) {
				v2f o;
				o.pos = UnityObjectToClipPos(vertex);
				o.uv = uv;
				return o;
			}

			fixed4 frag(v2f i) : SV_Target {
				float2 uv = i.uv / _ScreenParams.zw - 0.5;
				uv.y *= _ScreenParams.w / _ScreenParams.z;
				float3 dir = float3(uv * _Zoom, 1.0);
				float3 from = float3(24.0, _Speed * _Time.x + 35.25, 22.0);
				float tile2 = _Tile + _Tile;
				float s = 0.1, fade = 1.0;
				float3 v = 0;
				int steps = (int)_VolSteps, iterations = (int)_Iterations;
				for (int r = 0; r < steps; r++) {
					float3 p = from + s * dir * 0.5;
					p = abs(_Tile - fmod(p, tile2));
					float pa = 0.0, a = 0.0;
					for (int k = 0; k < iterations; k++) {
						p = abs(p) / dot(p, p) - _FormuParam;
						float len = length(p);
						a += abs(len - pa);
						pa = len;
					}
					float dm = max(0.0, _Darkmatter - a * a * 0.001);
					a *= a * a;
					if (r > 6) fade *= 1.0 - dm;
					float s2 = s * s;
					v += fade + float3(s, s2, s2 * s2) * a * _Brightness * fade;
					fade *= _Distfading;
					s += _StepSize;
				}
				float len = length(v);
				v = lerp(len.xxx, v, _Saturation);
				return fixed4(saturate(v * 0.01 - 0.1), 1.0);
			}
			ENDCG
		}
	}
}
