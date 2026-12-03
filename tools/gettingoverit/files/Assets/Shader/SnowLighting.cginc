// MC-Web: the lighting both snow shaders (Blackfire Studio/Snow/...) use, as
// the game's compiled shaders do it: a shade ramp looked up by view and light
// angle, light wrapped through the snow by its depth map (translucency), and
// glitter from a specular highlight plus an anisotropic band.
#ifndef SNOW_LIGHTING_INCLUDED
#define SNOW_LIGHTING_INCLUDED

sampler2D _Ramp;
half _RampPower, _Glitter, _Aniso, _Shininess, _Specular, _Depth;

struct SurfaceOutputSnow {
	fixed3 Albedo;
	fixed3 Normal;
	fixed3 Emission;
	half Specular;
	fixed Gloss;
	fixed Alpha;
	fixed3 Glitter;
	fixed Depth;
};

half4 LightingSnow(SurfaceOutputSnow s, half3 lightDir, half3 viewDir, half atten) {
	half3 h = normalize(lightDir + viewDir);
	half nh = max(0, dot(s.Normal, h));
	half nl = dot(s.Normal, lightDir);
	half nv = dot(s.Normal, viewDir);
	half3 light = _LightColor0.rgb * atten * s.Alpha;
	half3 ramp = tex2D(_Ramp, float2(nv * _RampPower, nl * light.r)).rgb;
	half4 diffuse;
	if (_WorldSpaceLightPos0.w != 0) {
		half wrap = nl + (1 - nl) * (clamp(s.Depth + _Depth, -1, 1) + saturate(-nl));
		half k = s.Alpha * atten * wrap;
		diffuse = half4(ramp * k, k);
	} else {
		diffuse = half4(ramp, 1);
	}
	half3 spec = saturate(s.Glitter * pow(nh, _Shininess * 128) * _Specular);
	half3 aniso = saturate(max(0, cos((nh + _Aniso) * UNITY_PI)) * diffuse.w * s.Glitter * _Glitter);
	return half4(diffuse.rgb * s.Albedo * _LightColor0.rgb + (spec + aniso) * light, s.Alpha);
}

#endif
