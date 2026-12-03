// MC-Web: the grass shaders' wind (Custom/GrassMovement, GrassMovement2), as
// the game's compiled shaders do it: 2D value noise over the vertex's
// world-space offset scrolled by time, scaled by how high up the texture it is.
#ifndef GRASS_WIND_INCLUDED
#define GRASS_WIND_INCLUDED

float GrassHash(float2 p) {
	return frac(sin(dot(p, float2(12.9898, 78.233))) * 43758.5453);
}

float GrassNoise(float2 p) {
	float2 i = floor(p), f = frac(p);
	float a = GrassHash(i), b = GrassHash(i + float2(1, 0)), c = GrassHash(i + float2(0, 1)), d = GrassHash(i + float2(1, 1));
	float2 u = f * f * (3.0 - 2.0 * f);
	return lerp(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}

void GrassWind(inout appdata_full v) {
	float3 w = mul((float3x3)unity_ObjectToWorld, v.vertex.xyz) + _Time.z;
	float h = v.texcoord.y;
	v.vertex.xyz += float3(GrassNoise(w.xy) * h * 0.05, GrassNoise(w.yz) * h * 0.001, GrassNoise(w.zx) * h * 0.05);
}

#endif
