// Browser build: online rooms take 8 players (the game was made for 4).
// Players 5-8 get their own colours, name tags and win counters; the game's
// MultiplayerManager, OnlinePlayerUI and WinCounterUI call these (webpatch.mjs).
using TMPro;
using UnityEngine;

public static class MCWebPlayers
{
	public const int Max = 8;

	// Players 5-8, in the game's muted style: purple, pink, cyan, white.
	private static readonly Color[] Extra =
	{
		new Color(0.56f, 0.38f, 0.74f, 1f),
		new Color(0.86f, 0.44f, 0.66f, 1f),
		new Color(0.28f, 0.66f, 0.68f, 1f),
		new Color(0.84f, 0.84f, 0.82f, 1f),
	};

	private static Color ColorOf(Color[] colors, int i)
	{
		return (colors != null && i < colors.Length) ? colors[i] : Extra[Mathf.Clamp(i - 4, 0, Extra.Length - 1)];
	}

	private static Material[] materials;

	// The players' line materials, made once from the game's four.
	public static Material[] Materials(Material[] four)
	{
		if (four == null || four.Length == 0 || four.Length >= Max) return four;
		if (materials != null && materials[0] == four[0]) return materials;
		materials = new Material[Max];
		for (int i = 0; i < Max; i++)
		{
			if (i < four.Length)
			{
				materials[i] = four[i];
				continue;
			}
			Material material = new Material(four[i % four.Length]);
			material.name = "Player " + (i + 1);
			material.color = ColorOf(null, i);
			materials[i] = material;
		}
		return materials;
	}

	// Name tags follow their players, so copies of the first will do. Win
	// counters sit in the screen's corners: players 5-8 go beside 1-4.
	public static void Extend(ref TextMeshProUGUI[] texts, ref Color[] colors, bool corners)
	{
		if (texts == null || texts.Length == 0 || texts.Length >= Max) return;
		TextMeshProUGUI[] more = new TextMeshProUGUI[Max];
		Color[] tints = new Color[Max];
		for (int i = 0; i < Max; i++)
		{
			tints[i] = ColorOf(colors, i);
			if (i < texts.Length)
			{
				more[i] = texts[i];
				continue;
			}
			TextMeshProUGUI from = texts[corners ? i % texts.Length : 0];
			TextMeshProUGUI copy = Object.Instantiate(from, from.transform.parent, false);
			copy.name = from.name + " " + (i + 1);
			copy.text = string.Empty;
			if (corners)
			{
				RectTransform rect = copy.rectTransform;
				rect.anchoredPosition += new Vector2((rect.anchorMin.x < 0.5f) ? 110f : -110f, 0f);
			}
			more[i] = copy;
		}
		texts = more;
		colors = tints;
	}
}
