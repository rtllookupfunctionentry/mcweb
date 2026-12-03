using UnityEngine;

// Stand-ins for Unity 5.5 types that Unity 2021 no longer has.

// MovieTexture: the browser build has no videos, so this is never set.
public class MCWebNoMovie
{
	public bool isPlaying { get { return false; } }

	public bool loop { get; set; }

	public AudioClip audioClip { get { return null; } }

	public void Play() { }

	public void Stop() { }

	public void Pause() { }

	public static implicit operator Texture(MCWebNoMovie movie)
	{
		return null;
	}
}

// GUIText: only the game's on-screen debug log used it; it shows nothing.
public class MCWebGUIText : MonoBehaviour
{
	public string text = string.Empty;

	public TextAnchor anchor;

	public int fontSize;

	public FontStyle fontStyle;

	public bool richText;
}
