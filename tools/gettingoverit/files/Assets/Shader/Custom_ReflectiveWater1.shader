// MC-Web: written to match the game's compiled shader (AssetRipper exports
// only a placeholder). Ambient-lit water that reflects the scene's reflection
// probe through a screen-space normal map, with a fixed sun highlight.
Shader "Custom/ReflectiveWater1" {
	Properties {
		_Color ("Main Color", Color) = (1,1,1,1)
		_ReflectColor ("Reflection Color", Color) = (1,1,1,0.5)
		_BumpMap ("Normalmap", 2D) = "bump" {}
	}
	SubShader {
		Tags { "Queue"="Transparent" "IgnoreProjector"="True" "RenderType"="Transparent" }
		LOD 100
		Pass {
			Name "BASE"
			Tags { "LightMode"="ForwardBase" }
			Blend SrcAlpha OneMinusSrcAlpha
			ZWrite Off
			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _BumpMap;
			fixed4 _Color, _ReflectColor, _LightColor0;

			struct v2f {
				float4 pos : SV_POSITION;
				float4 screen : TEXCOORD2;
				float3 toPoint : TEXCOORD3;
				float3 t0 : TEXCOORD4;
				float3 t1 : TEXCOORD5;
				float3 t2 : TEXCOORD6;
			};

			v2f vert(appdata_tan v) {
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.screen = ComputeScreenPos(o.pos);
				o.toPoint = mul(unity_ObjectToWorld, v.vertex).xyz - _WorldSpaceCameraPos;
				float3 n = UnityObjectToWorldNormal(v.normal);
				float3 t = UnityObjectToWorldDir(v.tangent.xyz);
				float3 b = cross(n, t) * v.tangent.w;
				o.t0 = float3(t.x, b.x, n.x);
				o.t1 = float3(t.y, b.y, n.y);
				o.t2 = float3(t.z, b.z, n.z);
				return o;
			}

			fixed4 frag(v2f i) : SV_Target {
				float3 n = UnpackNormal(tex2D(_BumpMap, i.screen.xy / i.screen.w));
				float3 normal = float3(dot(i.t0, n), dot(i.t1, n), dot(i.t2, n));
				float4 probe = UNITY_SAMPLE_TEXCUBE(unity_SpecCube0, reflect(i.toPoint, normal));
				float3 reflection = DecodeHDR(probe, unity_SpecCube0_HDR) * _ReflectColor.rgb;
				float facing = dot(normalize(i.toPoint), normal) + 1.0;
				float sun = pow(max(dot(normal, float3(-0.6, 0.6, -0.4)), 0.0), 10.0) * 1.5;
				float3 c = _Color.rgb * UNITY_LIGHTMODEL_AMBIENT.rgb * 2.0 + reflection * _ReflectColor.a * facing
					+ facing * facing * reflection + sun * _LightColor0.rgb;
				return fixed4(c, _Color.a);
			}
			ENDCG
		}
	}
	FallBack "Legacy Shaders/VertexLit"
}
