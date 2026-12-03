// The Escapists 2: translated from the game's own D3D11 shader for the WebGL build.
// Screen-space directional shadows (ScreenSpaceDirectionalLight.cs, OnRenderImage):
//   pass 0: Blit(source, shadowRT, mat, 0)   ray-march the camera depth along _LightDirectionInCameraSpace
//           -> (1,1,1,1) lit, or _Colour + _Intensity when occluded (more than 5 hits)
//   pass 1: Blit(source, destination, mat, 1) source * _ShadowTexture (when _Shadows != 0)
// Both passes must stay at these indexes.
Shader "Hidden/SSDL" {
	Properties {
		_MainTex ("", 2D) = "" {}
		_ShadowTexture ("", 2D) = "" {}
		_Colour ("Colour", Vector) = (1,1,1,1)
		_Intensity ("Intensity", Float) = 0
	}
	SubShader {

		// Pass 0: shadow ray-march
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#pragma target 3.0
			#include "UnityCG.cginc"

			sampler2D_float _CameraDepthTexture;
			float4 _CameraDepthTexture_ST;
			float4x4 _Projection;
			float3 _farPlaneCornerRay;
			float2 _HalfScreenSize;
			float2 _ScreenSize;
			float4 _Colour;
			float _Intensity;
			float _Shadows;
			float3 _LightDirectionInCameraSpace;

			struct appdata {
				float4 vertex : POSITION;
				float2 uv : TEXCOORD0;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv = v.uv * _CameraDepthTexture_ST.xy + _CameraDepthTexture_ST.zw;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				if (_Shadows == 0.0)
					return float4(1.0, 1.0, 1.0, 1.0);

				float2 ray = i.uv * (_farPlaneCornerRay.xy + _farPlaneCornerRay.xy) - _farPlaneCornerRay.xy;
				float rawDepth = tex2D(_CameraDepthTexture, i.uv).x;
				float eyeZ = 1.0 / (_ZBufferParams.z * rawDepth + _ZBufferParams.w);

				float3 csOrig;
				csOrig.z = -eyeZ;
				csOrig.xy = ray * csOrig.z;
				float3 csEnd = _LightDirectionInCameraSpace * 0.4 + csOrig;
				if (-0.01 < csEnd.z)
					csEnd = float3(-0.01, -0.01, -0.01);

				float4 H0 = mul(_Projection, float4(csOrig, 1.0));
				float4 H1 = mul(_Projection, float4(csEnd, 1.0));
				float k0 = 1.0 / H0.w;
				float k1 = 1.0 / H1.w;
				float Q0z = k0 * csOrig.z;
				float Q1z = csEnd.z * k1;

				float2 P0 = (H0.xy * _HalfScreenSize + H0.ww * _HalfScreenSize) * k0;
				float2 P1 = (H1.xy * _HalfScreenSize + H1.ww * _HalfScreenSize) * k1;

				// clip the end point to the screen
				float yMax = _ScreenSize.y - 0.5;
				float xMax = _ScreenSize.x - 0.5;
				bool yBig = yMax < P1.y;
				bool xBig = xMax < P1.x;
				bool yOut = (P1.y < 0.5) || yBig;
				bool xOut = (P1.x < 0.5) || xBig;
				float2 d = P1 - P0;
				float alpha = 0.0;
				if (yOut)
					alpha = (P1.y - (yBig ? yMax : 0.5)) / d.y;
				if (xOut)
					alpha = max((P1.x - (xBig ? xMax : 0.5)) / d.x, alpha);
				float2 clipped = (1.0 - alpha) * d;
				float steps = min(max(clipped.y, clipped.x), 100.0);
				float invStep = 1.0 / max(abs(d.y), abs(d.x));

				float dQ = Q1z - Q0z;
				float dk = k1 - k0;
				float4 shadowColour = _Colour + _Intensity;

				float2 P = P0;
				float k = k0;
				float Qz = Q0z;
				float hits = 0.0;
				[loop]
				for (int s = 0; (float)s < steps; s++)
				{
					P =d * invStep + P;
					k = dk * invStep + k;
					Qz = dQ * invStep + Qz;
					float2 suv = P / _ScreenSize;
					#if UNITY_UV_STARTS_AT_TOP
					suv.y = 1.0 - suv.y; // (camera.projectionMatrix is GL-style: y up)
					#endif
					float sceneD = tex2Dlod(_CameraDepthTexture, float4(suv, 0.0, 0.0)).x;
					float sceneZ = 1.0 / (_ZBufferParams.z * sceneD + _ZBufferParams.w);
					float rayZ = Qz / k;
					if (0.1 < (-rayZ - sceneZ))
					{
						hits += 1.0;
						if (5.0 < hits)
							return shadowColour;
					}
				}
				return float4(1.0, 1.0, 1.0, 1.0);
			}
			ENDCG
		}

		// Pass 1: apply the shadow texture
		Pass {
			ZWrite Off
			ZTest Always
			Cull Off

			CGPROGRAM
			#pragma vertex vert
			#pragma fragment frag
			#include "UnityCG.cginc"

			sampler2D _MainTex;
			sampler2D _ShadowTexture;
			float _Shadows;

			struct appdata {
				float4 vertex : POSITION;
				float2 uv : TEXCOORD0;
			};

			struct v2f {
				float4 pos : SV_POSITION;
				float2 uv : TEXCOORD0;
				float2 uv2 : TEXCOORD1;
			};

			v2f vert (appdata v)
			{
				v2f o;
				o.pos = UnityObjectToClipPos(v.vertex);
				o.uv2 = float2(0.0, 0.0);
				if (_Shadows == 1.0)
					o.uv2 = v.uv;
				o.uv = v.uv;
				return o;
			}

			float4 frag (v2f i) : SV_Target
			{
				if (_Shadows != 0.0)
					return tex2D(_MainTex, i.uv) * tex2D(_ShadowTexture, i.uv2);
				return tex2D(_MainTex, i.uv);
			}
			ENDCG
		}
	}
}
