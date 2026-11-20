using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Photon.Voice.Unity;
using UnityEngine;
using Zorro.Core;

// Voice chat in the browser. Unity's web player has no microphone and no
// audio filters, so Photon Voice stays off (VoiceClientHandler, webpatch-net.mjs)
// and the page carries the voices (WebRTC audio, play/peak-net.js). Each
// frame CharacterVoiceHandler hands its own numbers here (webpatch-net.mjs):
// how loud the game would play that voice (its AudioSource volume, the
// source's 3D falloff, the voice and master volume settings), where it is
// left/right of the listener, and the cutoffs of its muffle filters. The page
// plays the voice that way and says how loud it is now, which the game's
// mouths use as they use Photon's audio.
public static class MCWebVoice
{
#if UNITY_WEBGL && !UNITY_EDITOR
	[DllImport("__Internal")] private static extern float MCWebPeakNet_Voice(string userId, float volume, float pan, float lowpass, float highpass);
	[DllImport("__Internal")] private static extern float MCWebPeakNet_VoiceSelf(int transmit);
#else
	private static float MCWebPeakNet_Voice(string userId, float volume, float pan, float lowpass, float highpass) { return 0f; }
	private static float MCWebPeakNet_VoiceSelf(int transmit) { return 0f; }
#endif

	private static readonly Dictionary<AudioSource, AnimationCurve> curves = new Dictionary<AudioSource, AnimationCurve>();
	private static VoiceVolumeSetting voiceSetting;
	private static MasterVolumeSetting masterSetting;
	private static readonly float[] micBuffer = new float[256];

	// The level of this character's voice now (peak, 0..1), as
	// CharacterVoiceHandler's OnAudioFilterRead would have measured it.
	public static float Update(Character character, AudioSource source, bool muted, bool transmit, AudioListener listener, VoiceObscuranceFilter filter)
	{
		if (!MCWebNet.Available || character == null || source == null)
		{
			return 0f;
		}
		try
		{
			if (character.IsLocal)
			{
				return Self(character, transmit);
			}
			if (character.isBot || character.photonView == null || character.photonView.Owner == null)
			{
				return 0f;
			}
			string userId = character.photonView.Owner.UserId;
			if (string.IsNullOrEmpty(userId))
			{
				return 0f;
			}
			float volume = muted || !source.enabled ? 0f : source.volume * Settings();
			float pan = 0f;
			if (listener != null)
			{
				Vector3 at = source.transform.position;
				Vector3 ear = listener.transform.position;
				float blend = Mathf.Clamp01(source.spatialBlend);
				volume *= Mathf.Lerp(1f, Falloff(source, Vector3.Distance(at, ear)), blend);
				Vector3 to = at - ear;
				if (to.sqrMagnitude > 0.0001f)
				{
					pan = Mathf.Clamp(Vector3.Dot(listener.transform.right, to.normalized), -1f, 1f) * blend;
				}
			}
			float lowpass = 22000f;
			float highpass = 10f;
			if (filter != null)
			{
				if (filter.lowPass != null && filter.lowPass.enabled)
				{
					lowpass = filter.lowPass.cutoffFrequency;
				}
				if (filter.highPass != null && filter.highPass.enabled)
				{
					highpass = filter.highPass.cutoffFrequency;
				}
			}
			return MCWebPeakNet_Voice(userId, volume, pan, lowpass, highpass);
		}
		catch (Exception e)
		{
			Debug.LogError("MCWebVoice: " + e);
			return 0f;
		}
	}

	// This player's microphone: on while the game transmits (push to talk etc.);
	// its level moves the local mouth, as Photon Voice's microphone relay does.
	private static float Self(Character character, bool transmit)
	{
		float level = MCWebPeakNet_VoiceSelf(transmit ? 1 : 0);
		if (transmit && (bool)Singleton<MicrophoneRelay>.Instance)
		{
			for (int i = 0; i < micBuffer.Length; i++)
			{
				micBuffer[i] = level;
			}
			Singleton<MicrophoneRelay>.Instance.SendMic(micBuffer);
		}
		return level;
	}

	// The game's voice and master volume settings (0..1).
	private static float Settings()
	{
		if (GameHandler.Instance == null || GameHandler.Instance.SettingsHandler == null)
		{
			return 1f;
		}
		if (voiceSetting == null)
		{
			voiceSetting = GameHandler.Instance.SettingsHandler.GetSetting<VoiceVolumeSetting>();
		}
		if (masterSetting == null)
		{
			masterSetting = GameHandler.Instance.SettingsHandler.GetSetting<MasterVolumeSetting>();
		}
		float v = voiceSetting != null ? Mathf.Clamp01(voiceSetting.Value) : 1f;
		float m = masterSetting != null ? Mathf.Clamp01(masterSetting.Value) : 1f;
		return v * m;
	}

	// Unity's distance falloff for the source, from its own settings.
	private static float Falloff(AudioSource source, float distance)
	{
		float min = Mathf.Max(0.01f, source.minDistance);
		float max = Mathf.Max(min + 0.01f, source.maxDistance);
		switch (source.rolloffMode)
		{
		case AudioRolloffMode.Linear:
			return Mathf.Clamp01(1f - (distance - min) / (max - min));
		case AudioRolloffMode.Custom:
		{
			AnimationCurve curve;
			if (!curves.TryGetValue(source, out curve) || curve == null)
			{
				curve = source.GetCustomCurve(AudioSourceCurveType.CustomRolloff);
				curves[source] = curve;
			}
			return curve != null ? Mathf.Clamp01(curve.Evaluate(Mathf.Clamp01(distance / max))) : 1f;
		}
		default:
			return Mathf.Clamp01(min / Mathf.Max(min, Mathf.Min(distance, max)));
		}
	}
}
