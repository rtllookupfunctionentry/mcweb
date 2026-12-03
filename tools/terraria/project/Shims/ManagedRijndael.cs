using System;
using System.Security.Cryptography;

namespace Terraria.Web
{
	// Browser .NET has no AES, but player and achievement files are AES-CBC encrypted
	// (RijndaelManaged with its default 128-bit block). This is a plain managed copy of
	// the parts Terraria uses, so files stay byte-for-byte compatible with the PC game.
	public sealed class ManagedRijndael
	{
		public PaddingMode Padding = PaddingMode.PKCS7;

		public ICryptoTransform CreateEncryptor(byte[] key, byte[] iv) => new CbcTransform(key, iv, encrypt: true, Padding);

		public ICryptoTransform CreateDecryptor(byte[] key, byte[] iv) => new CbcTransform(key, iv, encrypt: false, Padding);

		sealed class CbcTransform : ICryptoTransform
		{
			const int Block = 16;
			readonly AesCore aes;
			readonly bool encrypt;
			readonly PaddingMode padding;
			readonly byte[] chain = new byte[Block];
			// Decrypting with padding: the newest block is held back until we know whether
			// it is the last one, because only the last one carries padding.
			byte[] heldBack;

			public CbcTransform(byte[] key, byte[] iv, bool encrypt, PaddingMode padding)
			{
				if (iv == null || iv.Length != Block) throw new CryptographicException("The IV must be 16 bytes.");
				if (padding != PaddingMode.PKCS7 && padding != PaddingMode.None)
					throw new CryptographicException("Only PKCS7 and no padding are supported.");
				aes = new AesCore(key);
				this.encrypt = encrypt;
				this.padding = padding;
				Buffer.BlockCopy(iv, 0, chain, 0, Block);
			}

			public int InputBlockSize => Block;
			public int OutputBlockSize => Block;
			public bool CanTransformMultipleBlocks => true;
			public bool CanReuseTransform => false;

			public int TransformBlock(byte[] input, int inputOffset, int inputCount, byte[] output, int outputOffset)
			{
				if (inputCount % Block != 0) throw new CryptographicException("Input is not a whole number of blocks.");
				if (encrypt)
				{
					for (int i = 0; i < inputCount; i += Block)
						EncryptBlock(input, inputOffset + i, output, outputOffset + i);
					return inputCount;
				}
				if (padding == PaddingMode.None)
				{
					for (int i = 0; i < inputCount; i += Block)
						DecryptBlock(input, inputOffset + i, output, outputOffset + i);
					return inputCount;
				}
				if (inputCount == 0) return 0;
				int written = 0;
				if (heldBack != null)
				{
					DecryptBlock(heldBack, 0, output, outputOffset);
					written = Block;
				}
				for (int i = 0; i < inputCount - Block; i += Block)
				{
					DecryptBlock(input, inputOffset + i, output, outputOffset + written);
					written += Block;
				}
				heldBack ??= new byte[Block];
				Buffer.BlockCopy(input, inputOffset + inputCount - Block, heldBack, 0, Block);
				return written;
			}

			public byte[] TransformFinalBlock(byte[] input, int inputOffset, int inputCount)
			{
				if (encrypt)
				{
					int total = padding == PaddingMode.PKCS7 ? (inputCount / Block + 1) * Block : inputCount;
					if (total % Block != 0) throw new CryptographicException("Input is not a whole number of blocks.");
					byte[] plain = new byte[total];
					Buffer.BlockCopy(input, inputOffset, plain, 0, inputCount);
					for (int i = inputCount; i < total; i++)
						plain[i] = (byte)(total - inputCount);
					byte[] result = new byte[total];
					for (int i = 0; i < total; i += Block)
						EncryptBlock(plain, i, result, i);
					return result;
				}
				if (inputCount % Block != 0) throw new CryptographicException("Input is not a whole number of blocks.");
				int held = heldBack != null ? Block : 0;
				byte[] outBuf = new byte[held + inputCount];
				if (heldBack != null) DecryptBlock(heldBack, 0, outBuf, 0);
				heldBack = null;
				for (int i = 0; i < inputCount; i += Block)
					DecryptBlock(input, inputOffset + i, outBuf, held + i);
				if (padding == PaddingMode.None || outBuf.Length == 0) return outBuf;
				int pad = outBuf[outBuf.Length - 1];
				if (pad < 1 || pad > Block) throw new CryptographicException("Padding is invalid.");
				for (int i = outBuf.Length - pad; i < outBuf.Length; i++)
					if (outBuf[i] != pad) throw new CryptographicException("Padding is invalid.");
				byte[] trimmed = new byte[outBuf.Length - pad];
				Buffer.BlockCopy(outBuf, 0, trimmed, 0, trimmed.Length);
				return trimmed;
			}

			void EncryptBlock(byte[] src, int srcOffset, byte[] dst, int dstOffset)
			{
				Span<byte> state = stackalloc byte[Block];
				for (int i = 0; i < Block; i++) state[i] = (byte)(src[srcOffset + i] ^ chain[i]);
				aes.Encrypt(state);
				for (int i = 0; i < Block; i++) chain[i] = dst[dstOffset + i] = state[i];
			}

			void DecryptBlock(byte[] src, int srcOffset, byte[] dst, int dstOffset)
			{
				Span<byte> cipher = stackalloc byte[Block];
				Span<byte> state = stackalloc byte[Block];
				for (int i = 0; i < Block; i++) cipher[i] = state[i] = src[srcOffset + i];
				aes.Decrypt(state);
				for (int i = 0; i < Block; i++)
				{
					dst[dstOffset + i] = (byte)(state[i] ^ chain[i]);
					chain[i] = cipher[i];
				}
			}

			public void Dispose() { }
		}

		// FIPS-197 AES on one 16-byte block, byte at a time.
		sealed class AesCore
		{
			static readonly byte[] Sbox = new byte[256];
			static readonly byte[] InvSbox = new byte[256];
			readonly byte[] roundKeys;
			readonly int rounds;

			static AesCore()
			{
				// Build the S-box from its definition: multiplicative inverse in GF(2^8)
				// followed by the affine transform.
				byte p = 1, q = 1;
				do
				{
					p = (byte)(p ^ (p << 1) ^ ((p & 0x80) != 0 ? 0x1B : 0));
					q ^= (byte)(q << 1);
					q ^= (byte)(q << 2);
					q ^= (byte)(q << 4);
					if ((q & 0x80) != 0) q ^= 0x09;
					byte x = (byte)(q ^ Rotl(q, 1) ^ Rotl(q, 2) ^ Rotl(q, 3) ^ Rotl(q, 4) ^ 0x63);
					Sbox[p] = x;
				} while (p != 1);
				Sbox[0] = 0x63;
				for (int i = 0; i < 256; i++) InvSbox[Sbox[i]] = (byte)i;
			}

			static byte Rotl(byte b, int n) => (byte)((b << n) | (b >> (8 - n)));

			static byte Xtime(byte b) => (byte)((b << 1) ^ ((b & 0x80) != 0 ? 0x1B : 0));

			static byte Mul(byte a, byte b)
			{
				byte r = 0;
				while (b != 0)
				{
					if ((b & 1) != 0) r ^= a;
					a = Xtime(a);
					b >>= 1;
				}
				return r;
			}

			public AesCore(byte[] key)
			{
				if (key == null || (key.Length != 16 && key.Length != 24 && key.Length != 32))
					throw new CryptographicException("The key must be 16, 24 or 32 bytes.");
				int nk = key.Length / 4;
				rounds = nk + 6;
				roundKeys = new byte[16 * (rounds + 1)];
				Buffer.BlockCopy(key, 0, roundKeys, 0, key.Length);
				byte rcon = 1;
				Span<byte> t = stackalloc byte[4];
				for (int i = nk; i < 4 * (rounds + 1); i++)
				{
					for (int j = 0; j < 4; j++) t[j] = roundKeys[(i - 1) * 4 + j];
					if (i % nk == 0)
					{
						byte first = t[0];
						t[0] = (byte)(Sbox[t[1]] ^ rcon);
						t[1] = Sbox[t[2]];
						t[2] = Sbox[t[3]];
						t[3] = Sbox[first];
						rcon = Xtime(rcon);
					}
					else if (nk > 6 && i % nk == 4)
					{
						for (int j = 0; j < 4; j++) t[j] = Sbox[t[j]];
					}
					for (int j = 0; j < 4; j++) roundKeys[i * 4 + j] = (byte)(roundKeys[(i - nk) * 4 + j] ^ t[j]);
				}
			}

			void AddRoundKey(Span<byte> s, int round)
			{
				for (int i = 0; i < 16; i++) s[i] ^= roundKeys[round * 16 + i];
			}

			public void Encrypt(Span<byte> s)
			{
				AddRoundKey(s, 0);
				for (int round = 1; round <= rounds; round++)
				{
					for (int i = 0; i < 16; i++) s[i] = Sbox[s[i]];
					ShiftRows(s);
					if (round != rounds) MixColumns(s);
					AddRoundKey(s, round);
				}
			}

			public void Decrypt(Span<byte> s)
			{
				AddRoundKey(s, rounds);
				for (int round = rounds - 1; round >= 0; round--)
				{
					InvShiftRows(s);
					for (int i = 0; i < 16; i++) s[i] = InvSbox[s[i]];
					AddRoundKey(s, round);
					if (round != 0) InvMixColumns(s);
				}
			}

			// The state is column-major: byte (row r, column c) is s[c * 4 + r].
			static void ShiftRows(Span<byte> s)
			{
				Span<byte> t = stackalloc byte[16];
				s.CopyTo(t);
				for (int r = 1; r < 4; r++)
					for (int c = 0; c < 4; c++)
						s[c * 4 + r] = t[((c + r) % 4) * 4 + r];
			}

			static void InvShiftRows(Span<byte> s)
			{
				Span<byte> t = stackalloc byte[16];
				s.CopyTo(t);
				for (int r = 1; r < 4; r++)
					for (int c = 0; c < 4; c++)
						s[((c + r) % 4) * 4 + r] = t[c * 4 + r];
			}

			static void MixColumns(Span<byte> s)
			{
				for (int c = 0; c < 4; c++)
				{
					int o = c * 4;
					byte a0 = s[o], a1 = s[o + 1], a2 = s[o + 2], a3 = s[o + 3];
					s[o] = (byte)(Xtime(a0) ^ Xtime(a1) ^ a1 ^ a2 ^ a3);
					s[o + 1] = (byte)(a0 ^ Xtime(a1) ^ Xtime(a2) ^ a2 ^ a3);
					s[o + 2] = (byte)(a0 ^ a1 ^ Xtime(a2) ^ Xtime(a3) ^ a3);
					s[o + 3] = (byte)(Xtime(a0) ^ a0 ^ a1 ^ a2 ^ Xtime(a3));
				}
			}

			static void InvMixColumns(Span<byte> s)
			{
				for (int c = 0; c < 4; c++)
				{
					int o = c * 4;
					byte a0 = s[o], a1 = s[o + 1], a2 = s[o + 2], a3 = s[o + 3];
					s[o] = (byte)(Mul(a0, 14) ^ Mul(a1, 11) ^ Mul(a2, 13) ^ Mul(a3, 9));
					s[o + 1] = (byte)(Mul(a0, 9) ^ Mul(a1, 14) ^ Mul(a2, 11) ^ Mul(a3, 13));
					s[o + 2] = (byte)(Mul(a0, 13) ^ Mul(a1, 9) ^ Mul(a2, 14) ^ Mul(a3, 11));
					s[o + 3] = (byte)(Mul(a0, 11) ^ Mul(a1, 13) ^ Mul(a2, 9) ^ Mul(a3, 14));
				}
			}
		}
	}
}
