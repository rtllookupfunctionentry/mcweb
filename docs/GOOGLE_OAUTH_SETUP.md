# Google login setup (for the Classroom import)

This takes about 10 minutes and is free. Use a **personal** Google account, not a school one. School accounts usually can't create Cloud projects, and you don't want the project tied to the school.

Google renames these menus now and then. If a name below doesn't match, look for the closest one; older layouts call the whole section "OAuth consent screen".

## 1. Create the project
1. Go to https://console.cloud.google.com and sign in with your personal account. Accept the terms if it asks.
2. Open the project picker at the top left, then **New project**.
3. Name it **Launcher** and click **Create**. Make sure it's the selected project afterwards.

## 2. Turn on the Classroom API
1. Menu ☰ → **APIs & Services** → **Library**.
2. Search **Google Classroom API**, open it, and click **Enable**.

## 3. Set up the sign-in screen (Google Auth Platform)
1. Menu ☰ → **APIs & Services** → **OAuth consent screen**. Newer layouts call it **Google Auth Platform**. Click **Get started** if it shows.
2. Fill in the **App information**:
   - App name: **Launcher**. Google rejects names containing "Google" or "Classroom".
   - User support email: your personal email.
3. Under **Audience**, choose **External**.
4. Under **Contact information**, enter your personal email.
5. Agree to the policy, then click **Create**.

## 4. Add the permissions the app asks for
1. In the same section, open **Data Access** → **Add or remove scopes**.
2. Tick, or paste under "Manually add scopes", these three:
   - `openid`
   - `.../auth/userinfo.email`, which shows "Connected as …" so people can disconnect
   - `https://www.googleapis.com/auth/classroom.courses.readonly`, which can only *view* the list of classes
3. Click **Update**, then **Save**.

## 5. Choose who can use it
In **Audience**, pick one of these:
- **Recommended:** click **Publish app**, so it's "In production" but unverified.
  - Anyone can try it, up to 100 people ever.
  - People see a "Google hasn't verified this app" warning. They get past it with **Advanced** → **Go to Launcher (unsafe)**.
  - Logins don't expire every week.
- Leave it in **Testing**: only emails you add under **Test users** (max 100) can sign in, and everyone has to log in again every 7 days.

## 6. Create the login keys
1. Open **Clients** (older layouts: **Credentials** → **Create credentials** → **OAuth client ID**).
2. Set up the client:
   - Application type: **Web application**
   - Name: **Launcher web**
   - Authorized JavaScript origins: `https://mcweb-8ek.pages.dev`
   - Authorized redirect URIs: `https://mcweb-8ek.pages.dev/api/google/callback`
3. Click **Create**. A box shows a **Client ID** and a **Client secret**.

## 7. Hand them over
- **Client ID:** it isn't secret, so paste it to Claude in chat.
- **Client secret:** **don't paste it in chat.** Add it to Cloudflare yourself:
  1. Go to https://dash.cloudflare.com → **Workers & Pages** → **mcweb** → **Settings** → **Variables and Secrets** → **Add**.
  2. Choose type **Secret**, name it `GOOGLE_CLIENT_SECRET`, paste the secret as the value, and click **Save**. Do this for **Production**, and again for **Preview** if it offers both.
- Tell Claude when it's done. Claude creates the other secret, the key that encrypts saved Google logins, without showing it to anyone.

## What to expect when testing
- On a school account, Google may say **"Access blocked"** or offer **"Request access"**. That's the school's under-18 app setting.
  - "Request access" sends a request for an app called "Launcher" to your school's Google admin. Whether to click it is up to you.
  - If it's blocked, the launcher falls back to classes you create yourself.
- If it works, people see their class list in the launcher and can map each class to a game.
