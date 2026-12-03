-- 2026-10-24: Stick Fight's online rooms take 8 players (the game allows 4).
-- migrate-16 went live with the old tagline; this brings the row in line.
UPDATE games SET tagline = 'Up to eight stick figures brawl across hundreds of maps, from your own copy. Online with an invite code.'
  WHERE id = 'stickfight';
