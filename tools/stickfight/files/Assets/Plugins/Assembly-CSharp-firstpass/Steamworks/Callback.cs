using System;

namespace Steamworks
{
	// The browser build's Callback<T>: Steam's native dispatcher can't call
	// into the browser build, so MCWebSteam.RunCallbacks delivers to every
	// registered one. Same API as Steamworks.NET's.
	public sealed class Callback<T> : IDisposable
	{
		public delegate void DispatchDelegate(T param);

		private DispatchDelegate m_Func;

		private bool m_bRegistered;

		public Callback(DispatchDelegate func, bool bGameServer = false)
		{
			Register(func);
		}

		public static Callback<T> Create(DispatchDelegate func)
		{
			return new Callback<T>(func);
		}

		public static Callback<T> CreateGameServer(DispatchDelegate func)
		{
			return new Callback<T>(func, bGameServer: true);
		}

		public void Dispose()
		{
			Unregister();
		}

		public void Register(DispatchDelegate func)
		{
			if (func == null)
			{
				throw new Exception("Callback function must not be null.");
			}
			m_Func = func;
			if (!m_bRegistered)
			{
				MCWebSteam.Callbacks<T>.List.Add(this);
				m_bRegistered = true;
			}
		}

		public void Unregister()
		{
			if (m_bRegistered)
			{
				MCWebSteam.Callbacks<T>.List.Remove(this);
				m_bRegistered = false;
			}
		}

		public void SetGameserverFlag()
		{
		}

		internal void Deliver(T param)
		{
			// A callback made by a component that's gone (a scene was reloaded)
			// stops, rather than run on a destroyed object.
			if (m_Func.Target is UnityEngine.Object owner && owner == null)
			{
				Unregister();
				return;
			}
			try
			{
				m_Func(param);
			}
			catch (Exception e)
			{
				CallbackDispatcher.ExceptionHandler(e);
			}
		}
	}
}
