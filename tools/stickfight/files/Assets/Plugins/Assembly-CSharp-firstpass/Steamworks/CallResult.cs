using System;

namespace Steamworks
{
	// The browser build's CallResult<T>: MCWebSteam completes the call it was
	// Set with, from RunCallbacks. Same API as Steamworks.NET's.
	public sealed class CallResult<T> : IDisposable
	{
		public delegate void APIDispatchDelegate(T param, bool bIOFailure);

		private APIDispatchDelegate m_Func;

		private SteamAPICall_t m_hAPICall = SteamAPICall_t.Invalid;

		public SteamAPICall_t Handle => m_hAPICall;

		public CallResult(APIDispatchDelegate func = null)
		{
			m_Func = func;
		}

		public static CallResult<T> Create(APIDispatchDelegate func = null)
		{
			return new CallResult<T>(func);
		}

		public void Dispose()
		{
			Cancel();
		}

		public void Set(SteamAPICall_t hAPICall, APIDispatchDelegate func = null)
		{
			if (func != null)
			{
				m_Func = func;
			}
			if (m_Func == null)
			{
				throw new Exception("CallResult function was null, you must either set it in the CallResult Constructor or in Set()");
			}
			Cancel();
			m_hAPICall = hAPICall;
			if (hAPICall != SteamAPICall_t.Invalid)
			{
				MCWebSteam.Register(hAPICall.m_SteamAPICall, this);
			}
		}

		public bool IsActive()
		{
			return m_hAPICall != SteamAPICall_t.Invalid;
		}

		public void Cancel()
		{
			if (m_hAPICall != SteamAPICall_t.Invalid)
			{
				MCWebSteam.Unregister(m_hAPICall.m_SteamAPICall, this);
				m_hAPICall = SteamAPICall_t.Invalid;
			}
		}

		public void SetGameserverFlag()
		{
		}

		internal void Deliver(T param, bool bIOFailure, ulong hAPICall)
		{
			if (m_hAPICall.m_SteamAPICall != hAPICall)
			{
				return;
			}
			m_hAPICall = SteamAPICall_t.Invalid;
			if (m_Func.Target is UnityEngine.Object owner && owner == null)
			{
				return;
			}
			try
			{
				m_Func(param, bIOFailure);
			}
			catch (Exception e)
			{
				CallbackDispatcher.ExceptionHandler(e);
			}
		}
	}
}
